import { setupE2e } from '~~/test/e2e'
import { asc, eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { cardCategory } from '~~/server/services/cards/card-status'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { section } from '~~/server/database/schema/section'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { insertSectionAt } from '~~/test/helpers/sections'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}

registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// Ready 1, Refined 2, Sprint 3 (todo) + 4 (in progress), Inbox 5; Sprint sits above Inbox.
async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const sprint = await insertSectionAt(database, projectId, 'Sprint', 2)
  await database.insert(card).values([
    { projectId, number: 1, rank: 1, title: 'Ready one', backlogSection: 'ready' },
    { projectId, number: 2, rank: 2, title: 'Refined one', backlogSection: 'refined' },
    { projectId, number: 3, rank: 3, title: 'Sprint one', backlogSection: sprint },
    { projectId, number: 4, rank: 4, title: 'Sprint two', backlogSection: sprint, statusId: await statusIdOf(database, projectId, 'in_progress') },
    { projectId, number: 5, rank: 5, title: 'Inbox one', backlogSection: 'inbox' }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  return { page, projectId, sprint }
}

async function open(page: Page, path: string) {
  await page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
}

const headings = (page: Page) => page.locator('[data-backlog-list] [data-backlog-section] [data-section-title]').allTextContents()
  .then(texts => texts.map(text => text.trim()))
const storedKeys = async (projectId: string) =>
  (await database.select({ key: section.key }).from(section).where(eq(section.projectId, projectId)).orderBy(asc(section.position))).map(item => item.key)
const storedCards = async (projectId: string) =>
  (await database.select({ number: card.number, section: card.backlogSection, rank: card.rank, status: cardCategory }).from(card)
    .where(eq(card.projectId, projectId)).orderBy(asc(card.rank)))
const boardKey = async (projectId: string) =>
  (await database.select({ key: project.boardSectionKey }).from(project).where(eq(project.id, projectId)))[0]!.key
const column = (page: Page, status: string) => page.locator(`[data-board-column="${status}"]`)
const boardKeys = (page: Page, status: string) => column(page, status).locator('[data-board-card]').evaluateAll(
  els => els.map(el => el.getAttribute('data-board-card'))
)

describe('choosing the section that feeds the board', { timeout: 120_000 }, async () => {
  await setupE2e()

  test('the owner picks a section by keyboard; it goes on top of the backlog, feeds the board and stays pinned while Ready is free', async () => {
    const { page, projectId, sprint } = await seed()
    await open(page, `/projects/${projectId}/settings?tab=board`)

    const select = page.locator('[data-settings-board-section]')
    expect(await select.inputValue()).toBe('ready')
    await select.focus()
    await select.selectOption({ label: 'Sprint' })
    await page.keyboard.press('Tab')
    expect(await page.locator('[data-settings-board-save]').evaluate(el => el === document.activeElement)).toBe(true)
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByText('The board now shows this section.', { exact: true }).isVisible()).toBe(true)

    expect(await boardKey(projectId)).toBe(sprint)
    expect(await storedKeys(projectId)).toEqual([sprint, 'ready', 'refined', 'inbox'])
    // Card ranks follow the new section order.
    expect((await storedCards(projectId)).map(item => `${item.number}@${item.section === sprint ? 'sprint' : item.section}`)).toEqual([
      '3@sprint', '4@sprint', '1@ready', '2@refined', '5@inbox'
    ])
    const types = (await database.select({ type: domainEvent.type }).from(domainEvent).where(eq(domainEvent.projectId, projectId))).map(item => item.type)
    expect(types).toEqual(expect.arrayContaining(['section.moved', 'project.board_section_changed']))

    // Backlog: Sprint on top with the tag, nothing else tagged, Sprint cannot be moved, Ready can no longer go above it.
    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => headings(page)).toEqual(['Sprint', 'Ready', 'Refined', 'Inbox'])
    expect(await page.locator('[data-board-tag]').count()).toBe(1)
    expect(await page.locator(`[data-backlog-section="${sprint}"] [data-board-tag]`).count()).toBe(1)
    expect(await page.locator(`[data-backlog-section="${sprint}"] [data-section-handle]`).getAttribute('draggable')).toBe('false')

    const itemDisabled = async (name: string) => (await page.getByRole('menuitem', { name }).getAttribute('aria-disabled')) === 'true'
    for (const [key, up, down, deletable] of [[sprint, true, true, false], ['ready', true, false, true]] as const) {
      await page.locator(`[data-section-actions="${key}"]`).focus()
      await page.keyboard.press('Enter')
      await page.getByRole('menuitem', { name: 'Move up' }).waitFor()
      expect([key, await itemDisabled('Move up'), await itemDisabled('Move down'), !(await itemDisabled('Delete section'))]).toEqual([key, up, down, deletable])
      await page.keyboard.press('Escape')
      await expect.poll(() => page.getByRole('menuitem', { name: 'Move up' }).count()).toBe(0)
    }

    // Board: the Sprint cards, named in the header line; a card moved there stays in Sprint.
    await open(page, `/projects/${projectId}/board`)
    await expect.poll(() => boardKeys(page, 'todo')).toEqual([`${prefix}-3`])
    expect(await boardKeys(page, 'in_progress')).toEqual([`${prefix}-4`])
    expect(await page.locator('[data-board-showing]').innerText()).toBe('Showing cards from Sprint')
    const [response] = await Promise.all([
      page.waitForResponse(res => res.url().endsWith(`/cards/${prefix}-3/position`) && res.request().method() === 'PATCH'),
      page.locator(`[data-board-card="${prefix}-3"]`).dragTo(column(page, 'in_progress').locator(`[data-board-card="${prefix}-4"]`), { targetPosition: { x: 20, y: 5 } })
    ])
    expect(response.ok()).toBe(true)
    await expect.poll(() => boardKeys(page, 'in_progress')).toEqual([`${prefix}-3`, `${prefix}-4`])
    expect((await storedCards(projectId)).find(item => item.number === 3)).toMatchObject({ section: sprint, status: 'in_progress' })

    // The overview timeline names the change.
    await open(page, `/projects/${projectId}`)
    await expect.poll(() => page.locator('[data-project-timeline]').innerText().then(text => text.replace(/\s+/g, ' '))).toContain('set the board to show Sprint')
  })

  test('the API refuses an unknown section and answers 200 for the section that already feeds the board', async () => {
    const { page, projectId } = await seed()
    await open(page, `/projects/${projectId}/settings?tab=board`)

    const answers = await page.evaluate(async (id) => {
      const send = async (sectionKey: string) => {
        const response = await fetch(`/api/v1/projects/${id}/board`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sectionKey }) })
        return response.status
      }
      return { unknown: await send('nope'), same: await send('ready') }
    }, projectId)
    expect(answers).toEqual({ unknown: 422, same: 200 })
    expect(await boardKey(projectId)).toBe('ready')
    expect(await storedKeys(projectId)).toEqual(['ready', 'refined', expect.any(String), 'inbox'])
  })
})
