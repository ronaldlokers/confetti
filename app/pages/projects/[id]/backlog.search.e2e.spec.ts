import { setupE2e } from '~~/test/e2e'
import { asc, eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

// No E: the search for 'e' below must match titles only, never the key.
const prefix = uniquePrefix().replaceAll('E', 'X')

let rows: CreatedRows = {}

registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  await database.insert(card).values([
    { projectId, number: 1, rank: 1, title: 'Zebra crossing', backlogSection: 'ready' },
    { projectId, number: 2, rank: 2, title: 'Alpha release', backlogSection: 'ready' },
    { projectId, number: 3, rank: 3, title: 'Café menu', backlogSection: 'refined' },
    { projectId, number: 12, rank: 4, title: 'Beta', backlogSection: 'inbox' },
    { projectId, number: 120, rank: 5, title: 'Gamma', backlogSection: 'inbox' }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
  return { page, projectId }
}

const visibleKeys = (page: Page) => page.locator('[data-card-row]').evaluateAll(rowsFound => rowsFound.map(row => row.getAttribute('data-card-row')))
const storedRanks = async (projectId: string) =>
  (await database.select({ number: card.number, rank: card.rank, section: card.backlogSection }).from(card)
    .where(eq(card.projectId, projectId)).orderBy(asc(card.number)))

describe('backlog search', async () => {
  await setupE2e()

  test('filters rows by key or title and updates the counts', { timeout: 60_000 }, async () => {
    const { page } = await seed()
    const search = page.getByRole('searchbox')
    await search.fill(`${prefix}-12`)
    await expect.poll(() => visibleKeys(page)).toEqual([`${prefix}-12`, `${prefix}-120`])
    await search.fill('  CAFE ')
    await expect.poll(() => visibleKeys(page)).toEqual([`${prefix}-3`])
    await search.fill('a')
    await expect.poll(() => visibleKeys(page)).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`, `${prefix}-12`, `${prefix}-120`])
    await search.fill('crossing')
    await expect.poll(() => visibleKeys(page)).toEqual([`${prefix}-1`])
    const counts = await page.locator('[data-backlog-section]').evaluateAll(items =>
      items.map(item => item.querySelector('[data-section-header] span.tabular-nums')?.textContent?.trim()))
    expect(counts).toEqual(['1', '0', '0'])
    await expect.poll(() => page.locator('[data-search-announcer]').innerText()).toBe('1 matching issue')
  })

  test('keeps the stored order and shows an empty state for sections without matches', { timeout: 60_000 }, async () => {
    const { page } = await seed()
    await page.getByRole('searchbox').fill('Beta')
    await expect.poll(() => visibleKeys(page)).toEqual([`${prefix}-12`])
    const empty = page.locator('[data-backlog-section="ready"] [data-section-no-matches]')
    await expect.poll(() => empty.innerText()).toBe('No matches in Ready')
    await page.getByRole('searchbox').fill('e')
    await expect.poll(() => visibleKeys(page)).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`, `${prefix}-12`])
  })

  test('shows one message with a Clear search button when nothing matches', { timeout: 60_000 }, async () => {
    const { page } = await seed()
    await page.getByRole('searchbox').fill('nothing like this')
    await page.locator('[data-search-empty]').waitFor()
    expect(await page.locator('[data-card-row]').count()).toBe(0)
    expect(await page.locator('[data-search-empty]').innerText()).toContain('No matching issues')
    await page.locator('[data-search-clear-all]').click()
    await expect.poll(() => visibleKeys(page)).toHaveLength(5)
    expect(await page.getByRole('searchbox').inputValue()).toBe('')
  })

  test('the clear button and Escape restore the full backlog', { timeout: 60_000 }, async () => {
    const { page } = await seed()
    const search = page.getByRole('searchbox')
    await search.fill('Alpha')
    await expect.poll(() => visibleKeys(page)).toEqual([`${prefix}-2`])
    await page.locator('[data-backlog-search-clear]').click()
    await expect.poll(() => visibleKeys(page)).toHaveLength(5)
    await search.fill('Alpha')
    await expect.poll(() => visibleKeys(page)).toEqual([`${prefix}-2`])
    await search.press('Escape')
    await expect.poll(() => visibleKeys(page)).toHaveLength(5)
  })

  test('"/" focuses the search outside inputs and types a slash inside one', { timeout: 60_000 }, async () => {
    const { page } = await seed()
    await page.locator('body').press('/')
    await expect.poll(() => page.getByRole('searchbox').evaluate(input => input === document.activeElement)).toBe(true)
    await page.getByRole('searchbox').type('a/b')
    expect(await page.getByRole('searchbox').inputValue()).toBe('a/b')
  })

  test('reordering is disabled with a reason while filtered, and ranks stay untouched', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const before = await storedRanks(projectId)
    await page.getByRole('searchbox').fill('Alpha')
    await expect.poll(() => visibleKeys(page)).toEqual([`${prefix}-2`])
    const handle = page.locator(`[data-card-row="${prefix}-2"] [data-row-handle]`)
    expect(await handle.isDisabled()).toBe(true)
    expect(await handle.getAttribute('title')).toBe('Clear the search to reorder')
    expect(await page.locator(`[data-card-row="${prefix}-2"]`).getAttribute('draggable')).toBe('false')
    const sectionHandle = page.locator('[data-backlog-section="refined"] [data-section-handle]')
    expect(await sectionHandle.getAttribute('draggable')).toBe('false')
    expect(await sectionHandle.getAttribute('title')).toBe('Clear the search to reorder')
    const boundary = page.locator('[data-backlog-boundary="ready-refined"]')
    expect(await boundary.getAttribute('aria-disabled')).toBe('true')
    await boundary.focus()
    await boundary.press('Space')
    await boundary.press('ArrowDown')
    await boundary.press('Enter')
    expect(await page.locator('[data-keyboard-hint]').count()).toBe(0)
    await page.getByRole('searchbox').fill('')
    await expect.poll(() => visibleKeys(page)).toHaveLength(5)
    expect(await handle.isDisabled()).toBe(false)
    expect(await storedRanks(projectId)).toEqual(before)
  })
})
