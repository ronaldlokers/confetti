import { statusIdOf } from '~~/test/helpers/status'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { seedCardPage } from '~~/test/helpers/card-page'
import { type E2ePage as Page, reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// Ready, in stored rank order: CF-10 (todo, oldest), CF-2 (in progress), CF-9 (todo, newest), CF-1 (in progress).
// Inbox: CF-5 (todo).
async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const inProgressId = await statusIdOf(database, projectId, 'in_progress')
  const ready = [
    { number: 10, updatedAt: new Date('2026-12-01T10:00:00Z') },
    { number: 2, statusId: inProgressId, updatedAt: new Date('2026-12-03T10:00:00Z') },
    { number: 9, updatedAt: new Date('2026-12-04T10:00:00Z') },
    { number: 1, statusId: inProgressId, updatedAt: new Date('2026-12-02T10:00:00Z') }
  ]
  await database.insert(card).values([
    ...ready.map((item, index) => ({ projectId, ...item, rank: index + 1, title: `Card ${item.number}`, backlogSection: 'ready' })),
    { projectId, number: 5, rank: 5, title: 'Card 5', backlogSection: 'inbox' }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
  await waitForIdle(page)
  return { page, projectId }
}

const keys = (numbers: number[]) => numbers.map(number => `${prefix}-${number}`)
const sectionKeys = (page: Page, section: string) => page.locator(`[data-backlog-section="${section}"] [data-card-row]`)
  .evaluateAll(found => found.map(row => row.getAttribute('data-card-row')))
const sortParam = (page: Page) => new URL(page.url()).searchParams.get('sort')
async function pick(page: Page, label: string) {
  await page.locator('[data-backlog-sort]').click()
  await page.getByRole('menuitemcheckbox', { name: label, exact: true }).click()
}

describe('sort the backlog', { timeout: 60_000 }, async () => {
  await setupE2e()

  test('sorts each section for the view only, in the URL, and manual order restores the ranks', async () => {
    const { page, projectId } = await seed()
    expect(await sectionKeys(page, 'ready')).toEqual(keys([10, 2, 9, 1]))
    expect(await page.locator('[data-row-handle]').first().isDisabled()).toBe(false)

    await pick(page, 'Key')
    await expect.poll(() => sectionKeys(page, 'ready')).toEqual(keys([1, 2, 9, 10]))
    expect(await sectionKeys(page, 'inbox')).toEqual(keys([5]))
    expect(sortParam(page)).toBe('key')
    expect(await page.locator('[data-backlog-sort]').innerText()).toContain('Key')
    // A sorted view is not the stored order, so it can't be dragged.
    expect(await page.locator('[data-row-handle]').evaluateAll(found => found.every(handle => (handle as HTMLButtonElement).disabled))).toBe(true)
    expect(await page.locator('[data-card-row]').first().getAttribute('draggable')).toBe('false')

    await pick(page, 'Status')
    await expect.poll(() => sectionKeys(page, 'ready')).toEqual(keys([2, 1, 10, 9]))
    await pick(page, 'Recently updated')
    await expect.poll(() => sectionKeys(page, 'ready')).toEqual(keys([9, 2, 1, 10]))

    await reloadPage(page)
    expect(await sectionKeys(page, 'ready')).toEqual(keys([9, 2, 1, 10]))
    expect(sortParam(page)).toBe('updated')

    await pick(page, 'Manual order')
    await expect.poll(() => sectionKeys(page, 'ready')).toEqual(keys([10, 2, 9, 1]))
    expect(sortParam(page)).toBeNull()
    expect(await page.locator('[data-row-handle]').first().isDisabled()).toBe(false)

    const stored = await database.select({ number: card.number, rank: card.rank }).from(card)
      .where(eq(card.projectId, projectId)).orderBy(asc(card.rank))
    expect(stored).toEqual([{ number: 10, rank: 1 }, { number: 2, rank: 2 }, { number: 9, rank: 3 }, { number: 1, rank: 4 }, { number: 5, rank: 5 }])
  })
})
