import { setupE2e } from '~~/test/e2e'
import { and, eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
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

// A project with a fourth section, "Sprint 13", stored between Ready and Refined.
async function seedFourSections() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const sprint = await insertSectionAt(database, projectId, 'Sprint 13', 1)
  await database.insert(card).values([
    { projectId, number: 1, rank: 1, title: 'In ready', backlogSection: 'ready' },
    { projectId, number: 2, rank: 2, title: 'First in sprint', backlogSection: sprint },
    { projectId, number: 3, rank: 3, title: 'Second in sprint', backlogSection: sprint },
    { projectId, number: 4, rank: 4, title: 'In refined', backlogSection: 'refined' },
    { projectId, number: 5, rank: 5, title: 'In inbox', backlogSection: 'inbox' }
  ])
  return { page, projectId, sprint }
}

async function open(page: Page, path: string) {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
}

const sectionOf = async (projectId: string, number: number) =>
  (await database.select({ section: card.backlogSection }).from(card)
    .where(and(eq(card.projectId, projectId), eq(card.number, number))))[0]?.section

describe('stored backlog sections', async () => {
  await setupE2e()

  test('shows the stored sections in stored order and labels a dragged boundary', { timeout: 60_000 }, async () => {
    const { page, projectId, sprint } = await seedFourSections()
    await open(page, `/projects/${projectId}/backlog`)
    const backlog = page.locator('[data-backlog-list]')

    await expect.poll(() => backlog.locator('[data-backlog-section] [data-section-title]').allTextContents()
      .then(texts => texts.map(text => text.trim()))).toEqual(['Ready', 'Sprint 13', 'Refined', 'Inbox'])
    await expect.poll(() => backlog.locator(`[data-backlog-section="${sprint}"] [data-card-row]`)
      .evaluateAll(items => items.map(item => item.getAttribute('data-card-row')))).toEqual([`${prefix}-2`, `${prefix}-3`])

    // Drag the Sprint 13 / Refined divider down across the refined row: it moves into Sprint 13.
    const handle = backlog.locator(`[data-backlog-boundary="${sprint}-refined"] [data-boundary-handle]`)
    const handleBox = await handle.boundingBox()
    const target = await backlog.locator(`[data-card-row="${prefix}-4"]`).boundingBox()
    if (!handleBox || !target) throw new Error('Drag points are not visible')
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(handleBox.x + handleBox.width / 2, target.y + target.height / 2 + 4, { steps: 15 })
    await expect.poll(() => backlog.locator('[data-boundary-count]').allTextContents()).toEqual(['Move 1 card to Sprint 13'])
    await page.mouse.up()
    await expect.poll(() => sectionOf(projectId, 4)).toBe(sprint)
    expect(await sectionOf(projectId, 3)).toBe(sprint)
    expect(await sectionOf(projectId, 5)).toBe('inbox')
  })

  test('moves a card into the extra section with the keyboard', { timeout: 60_000 }, async () => {
    const { page, projectId, sprint } = await seedFourSections()
    await open(page, `/projects/${projectId}/backlog`)
    const hint = page.locator('[data-keyboard-hint]')

    await page.getByRole('button', { name: `Reorder ${prefix}-4` }).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null))
      .toBe(`Moving ${prefix}-4 in Sprint 13, position 3 of 3.`)
    const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/api/'))
    await page.keyboard.press('Enter')
    await saved
    await expect.poll(() => sectionOf(projectId, 4)).toBe(sprint)
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null))
      .toBe(`${prefix}-4 moved to Sprint 13, position 3 of 3.`)
  })

  test('lists the stored names in the card page picker and shows the current name in the activity', { timeout: 60_000 }, async () => {
    const { page, projectId, sprint } = await seedFourSections()
    await open(page, `/cards/${prefix}-1`)
    const details = page.locator('[data-card-fields]')

    await details.getByRole('button', { name: `Change the backlog section of ${prefix}-1` }).click()
    await expect.poll(() => page.getByRole('menuitemcheckbox').allTextContents()).toEqual(['Ready', 'Sprint 13', 'Refined', 'Inbox'])
    await page.getByRole('menuitemcheckbox', { name: 'Sprint 13' }).click()
    await expect.poll(() => sectionOf(projectId, 1)).toBe(sprint)
    await expect.poll(() => details.getByText('Sprint 13', { exact: true }).isVisible()).toBe(true)

    // Events store the key, so a renamed section shows its current name.
    await database.update(section).set({ name: 'Sprint 14' }).where(and(eq(section.projectId, projectId), eq(section.key, sprint)))
    await open(page, `/cards/${prefix}-1`)
    await expect.poll(() => page.locator('[data-card-activity] [data-activity-text]').allTextContents()
      .then(texts => texts.some(text => /moved .* to Sprint 14/.test(text.replace(/\s+/g, ' '))))).toBe(true)
  })

  test('rejects a section that is not in the project with 422', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seedFourSections()
    await open(page, `/projects/${projectId}/backlog`)

    const statuses = await page.evaluate(async ({ id, prefix }) => {
      const send = async (url: string, method: string, body: unknown) =>
        (await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status
      return [
        await send(`/api/v1/projects/${id}/cards`, 'POST', { title: 'Nowhere', backlogSection: 'not-a-section' }),
        await send(`/api/v1/cards/${prefix}-1/position`, 'PATCH', { backlogSection: 'not-a-section', beforeCardKey: null }),
        await send(`/api/v1/projects/${id}/backlog/cards`, 'PATCH', { fromSection: 'inbox', toSection: 'not-a-section', cardKeys: [`${prefix}-5`] })
      ]
    }, { id: projectId, prefix })

    expect(statuses).toEqual([422, 422, 422])
  })
})
