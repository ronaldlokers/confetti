import { url } from '@nuxt/test-utils/e2e'
import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'
import type { E2ePage as Page } from '~~/test/helpers/page'

import { card } from '~~/server/database/schema/card'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { projectStatus } from '~~/server/database/schema/project-status'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { seedCardPage } from '~~/test/helpers/card-page'
import { statusIdOf } from '~~/test/helpers/status'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

const DAY = 86_400_000

// A project with To Do, In Progress and Done plus Review (in progress) and Shipped (done), in that order.
// Each card is [status name, days since it was finished]; card n is CF-n.
async function seed(cards: [string, number?][], size = { width: 1280, height: 900 }) {
  const { page, projectId } = await seedCardPage(next => (rows = next), { prefix })
  const extra = await database.insert(projectStatus).values([
    { projectId, name: 'Review', category: 'in_progress', position: 4 },
    { projectId, name: 'Shipped', category: 'done', position: 5 }
  ]).returning({ id: projectStatus.id, name: projectStatus.name })
  const ids: Record<string, string> = {
    'To Do': await statusIdOf(database, projectId, 'todo'),
    'In Progress': await statusIdOf(database, projectId, 'in_progress'),
    'Done': await statusIdOf(database, projectId, 'done'),
    ...Object.fromEntries(extra.map(item => [item.name, item.id]))
  }
  const created = await database.insert(card).values(cards.map(([name], index) => ({
    projectId, number: index + 1, rank: index + 1, title: `Card ${index + 1}`, type: 'issue' as const, backlogSection: 'ready' as const, statusId: ids[name]!
  }))).returning({ id: card.id, number: card.number })
  const events = cards.flatMap(([, doneAgo], index) => doneAgo === undefined
    ? []
    : [{
        type: 'card.updated',
        version: 1,
        actorId: rows.userId!,
        projectId,
        aggregateType: 'card',
        aggregateId: created.find(row => row.number === index + 1)!.id,
        payload: { key: `${prefix}-${index + 1}`, changes: { status: 'done' } },
        occurredAt: new Date(Date.now() - doneAgo * DAY)
      }])
  if (events.length) await database.insert(domainEvent).values(events)
  await page.setViewportSize(size)
  await page.goto(url(`/projects/${projectId}/board`), { waitUntil: 'hydration' })
  return { page, projectId, ids }
}

const headings = (page: Page) => page.locator('[data-board-column] h2').allInnerTexts()
const keysIn = (page: Page, name: string) => page.locator(`[data-board-column]:has(h2:text-is("${name}")) [data-board-card]`)
  .evaluateAll(els => els.map(el => el.getAttribute('data-board-card')))
const statusOf = async (projectId: string, key: string) => (await database.select({ id: card.statusId }).from(card)
  .where(and(eq(card.projectId, projectId), eq(card.number, Number(key.split('-')[1])))))[0]?.id

describe('board columns from the project statuses', { timeout: 120_000 }, async () => {
  await setupE2e()

  test('swipes sideways on a phone, opening on the work in progress', async () => {
    const { page } = await seed([['To Do'], ['In Progress']], { width: 390, height: 800 })
    const column = async (name: string) => (await page.locator(`[data-board-column]:has(h2:text-is("${name}"))`).boundingBox())!
    await expect.poll(async () => Math.round((await column('In Progress')).x)).toBeLessThan(30)
    // Side by side, not stacked, and To Do is a swipe back.
    expect((await column('To Do')).y).toBe((await column('In Progress')).y)
    expect((await column('To Do')).x).toBeLessThan(0)
  })

  test('shows one column per status in board order, with its cards', async () => {
    const { page, projectId } = await seed([['Review'], ['To Do'], ['Shipped', 1]])
    await expect.poll(() => headings(page)).toEqual(['To Do', 'In Progress', 'Done', 'Review', 'Shipped'])
    expect(await keysIn(page, 'Review')).toEqual([`${prefix}-1`])
    expect(await keysIn(page, 'Shipped')).toEqual([`${prefix}-3`])

    // Reordering the statuses reorders the columns.
    const [review] = await database.select({ id: projectStatus.id }).from(projectStatus)
      .where(and(eq(projectStatus.projectId, projectId), eq(projectStatus.name, 'Review')))
    await database.update(projectStatus).set({ position: 100 }).where(eq(projectStatus.id, review!.id))
    await page.goto(url(`/projects/${projectId}/board`), { waitUntil: 'hydration' })
    await expect.poll(() => headings(page)).toEqual(['To Do', 'In Progress', 'Done', 'Shipped', 'Review'])
  })

  test('moves a card into a custom column by keyboard and offers the same statuses on the card page', async () => {
    const { page, projectId, ids } = await seed([['In Progress']])
    const first = page.locator(`[data-board-card="${prefix}-1"]`)
    await expect.poll(() => keysIn(page, 'In Progress')).toEqual([`${prefix}-1`])
    await first.focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => keysIn(page, 'Review')).toEqual([`${prefix}-1`])
    await page.keyboard.press('Space')
    await expect.poll(() => statusOf(projectId, `${prefix}-1`)).toBe(ids.Review)

    await page.goto(url(`/cards/${prefix}-1`), { waitUntil: 'hydration' })
    await page.locator('[data-status-button]').click()
    await expect.poll(() => page.getByRole('menuitemcheckbox').allInnerTexts())
      .toEqual(['To Do', 'In Progress', 'Done', 'Review', 'Shipped'])
    await page.getByRole('menuitemcheckbox', { name: 'Shipped' }).click()
    await expect.poll(() => statusOf(projectId, `${prefix}-1`)).toBe(ids.Shipped)
    await expect.poll(() => page.locator('[data-status-pill]').innerText()).toBe('Shipped')
  })

  test('every done column shows only recently finished cards', async () => {
    const { page } = await seed([['Done', 2], ['Done', 40], ['Shipped', 3], ['Shipped', 60]])
    await expect.poll(() => keysIn(page, 'Done')).toEqual([`${prefix}-1`])
    expect(await keysIn(page, 'Shipped')).toEqual([`${prefix}-3`])
  })

  test('on mobile every column stays reachable, side by side', async () => {
    const { page } = await seed([['Shipped', 1]], { width: 390, height: 800 })
    const columns = page.locator('[data-board-column]')
    await expect.poll(() => columns.count()).toBe(5)
    const last = columns.last()
    await last.scrollIntoViewIfNeeded()
    await expect.poll(async () => {
      const box = (await last.boundingBox())!
      return box.x >= 0 && box.x + box.width <= 390
    }).toBe(true)
    expect(new Set(await columns.evaluateAll(els => els.map(el => el.getBoundingClientRect().top))).size).toBe(1)
  })
})
