import { setupE2e } from '~~/test/e2e'
import { asc, eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { domainEvent } from '~~/server/database/schema/domain-event'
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

// Ready 1, Refined 2, Sprint 3 + 4 (done, so not in the backlog list), Inbox 5, 6; Sprint sits above Inbox.
async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const sprint = await insertSectionAt(database, projectId, 'Sprint', 2)
  const inserted = await database.insert(card).values([
    { projectId, number: 1, rank: 1, title: 'Ready one', backlogSection: 'ready' },
    { projectId, number: 2, rank: 2, title: 'Refined one', backlogSection: 'refined' },
    { projectId, number: 3, rank: 3, title: 'Sprint one', backlogSection: sprint },
    { projectId, number: 4, rank: 4, title: 'Sprint done', backlogSection: sprint, statusId: await statusIdOf(database, projectId, 'done') },
    { projectId, number: 5, rank: 5, title: 'Inbox one', backlogSection: 'inbox' },
    { projectId, number: 6, rank: 6, title: 'Inbox two', backlogSection: 'inbox' }
  ]).returning({ id: card.id, number: card.number })
  // History from before the delete, which names the section the card was created in.
  await database.insert(domainEvent).values({
    actorId: rows.userId!,
    projectId,
    aggregateType: 'card',
    aggregateId: inserted.find(item => item.number === 3)!.id,
    type: 'card.created',
    version: 1,
    payload: { key: `${prefix}-3`, title: 'Sprint one', description: null, backlogSection: sprint, status: 'todo', rank: 3 },
    occurredAt: new Date(Date.UTC(2026, 0, 1, 10))
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, `/projects/${projectId}/backlog`)
  await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Sprint', 'Inbox'])
  return { page, projectId, sprint }
}

async function open(page: Page, path: string) {
  await page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
}

const headings = (page: Page) => page.locator('[data-backlog-list] [data-backlog-section] [data-section-title]').allTextContents()
  .then(texts => texts.map(text => text.trim()))
const storedCards = async (projectId: string) =>
  (await database.select({ number: card.number, section: card.backlogSection, rank: card.rank }).from(card)
    .where(eq(card.projectId, projectId)).orderBy(asc(card.rank))).map(item => `${item.number}@${item.section}:${item.rank}`)
const cardsIn = (page: Page, key: string) => page.locator(`[data-backlog-section="${key}"] [data-card-row]`)
  .evaluateAll(items => items.map(item => item.getAttribute('data-card-row')))
const focusedIs = (page: Page, selector: string) => page.evaluate(selector => document.activeElement?.matches(selector) ?? false, selector)

async function openSectionMenu(page: Page, key: string) {
  await page.locator(`[data-section-actions="${key}"]`).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.getByRole('menu').count()).toBe(1)
}

describe('deleting backlog sections', async () => {
  await setupE2e()

  test('moves the cards (done ones too) to the chosen section by keyboard, keeps their order and the old name in the history', { timeout: 90_000 }, async () => {
    const { page, projectId, sprint } = await seed()

    await openSectionMenu(page, sprint)
    await page.getByRole('menuitem', { name: /Delete section/ }).click()
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.getByText('Delete Sprint?').isVisible()).toBe(true)
    await expect.poll(() => dialog.getByText('This section holds 1 card.').isVisible()).toBe(true)
    // Inbox is preselected; two arrow presses on the select go up to Ready.
    await expect.poll(() => dialog.locator('select').inputValue()).toBe('inbox')
    await dialog.locator('select').focus()
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => dialog.getByText('Move 1 card to Ready and delete Sprint.').isVisible()).toBe(true)
    // Cancel, then the destructive button.
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect.poll(() => focusedIs(page, '[data-confirm-delete]')).toBe(true)
    await page.keyboard.press('Enter')

    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    // Ready's own card first, then the moved ones in their old order (the done card is not listed).
    await expect.poll(() => cardsIn(page, 'ready')).toEqual([`${prefix}-1`, `${prefix}-3`])
    expect(await storedCards(projectId)).toEqual([
      '1@ready:1', '3@ready:2', '4@ready:3', '2@refined:4', '5@inbox:5', '6@inbox:6'
    ])
    // Focus lands on the menu button of the section that took its place.
    await expect.poll(() => focusedIs(page, '[data-section-actions="inbox"]')).toBe(true)

    // The card page still names the deleted section, and records the move.
    await open(page, `/cards/${prefix}-3`)
    await expect.poll(() => page.getByText('created this issue in Sprint').count()).toBe(1)
    await expect.poll(() => page.getByText('moved this issue to Ready').count()).toBe(1)
    const [stored] = await database.select().from(section).where(eq(section.key, sprint))
    expect(stored?.deletedAt).toBeInstanceOf(Date)
  })

  test('asks only to confirm for an empty section', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const empty = await insertSectionAt(database, projectId, 'Empty', 2)
    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Empty', 'Sprint', 'Inbox'])
    const before = await storedCards(projectId)

    await openSectionMenu(page, empty)
    await page.getByRole('menuitem', { name: /Delete section/ }).click()
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.getByText('Delete Empty?').isVisible()).toBe(true)
    await expect.poll(() => dialog.getByText('It is empty.').isVisible()).toBe(true)
    expect(await dialog.locator('select').count()).toBe(0)

    // Cancel keeps it and gives focus back to its menu button.
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await expect.poll(() => focusedIs(page, `[data-section-actions="${empty}"]`)).toBe(true)
    expect(await headings(page)).toContain('Empty')

    await openSectionMenu(page, empty)
    await page.getByRole('menuitem', { name: /Delete section/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete section' }).click()
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Sprint', 'Inbox'])
    expect(await storedCards(projectId)).toEqual(before)
  })

  test('shows Inbox and the section that feeds the board with a disabled Delete and the reason', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()

    for (const [key, reason] of [['inbox', 'Inbox can\'t be deleted.'], ['ready', 'The section that feeds the board can\'t be deleted.']] as const) {
      await openSectionMenu(page, key)
      const item = page.getByRole('menuitem', { name: /Delete section/ })
      await expect.poll(() => item.isVisible()).toBe(true)
      await expect.poll(() => item.getAttribute('data-disabled')).toBe('')
      expect(await item.innerText()).toContain(reason)
      await page.keyboard.press('Escape')
      await expect.poll(() => page.getByRole('menu').count()).toBe(0)
    }
    expect((await storedCards(projectId)).length).toBe(6)
  })

  test('the server refuses a section holding only finished cards without a destination, and the dialog then asks for one', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const doneOnly = await insertSectionAt(database, projectId, 'Archive', 2)
    await database.insert(card).values({ projectId, number: 7, rank: 7, title: 'Old', backlogSection: doneOnly, statusId: await statusIdOf(database, projectId, 'done') })
    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => headings(page)).toContain('Archive')

    await openSectionMenu(page, doneOnly)
    await page.getByRole('menuitem', { name: /Delete section/ }).click()
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.getByText('It is empty.').isVisible()).toBe(true)
    await dialog.getByRole('button', { name: 'Delete section' }).click()
    await expect.poll(() => dialog.getByText('This section holds finished cards.').isVisible()).toBe(true)
    await dialog.getByRole('button', { name: 'Delete section' }).click()

    await expect.poll(() => headings(page)).not.toContain('Archive')
    expect((await storedCards(projectId)).find(item => item.startsWith('7@'))).toMatch(/^7@inbox:/)
  })
})
