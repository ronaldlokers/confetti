import { statusIdOf } from '~~/test/helpers/status'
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

// Epics CF-10 "Sprints" and CF-11 "Labels". Ready: CF-1 (Sprints, todo), CF-2 (Sprints, in progress).
// Refined: CF-3 (Labels, todo). Inbox: CF-4 (no epic, in progress).
async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const [sprints, labels] = await database.insert(card).values([
    { projectId, number: 10, rank: 10, title: 'Sprints', type: 'epic' as const, backlogSection: 'inbox' },
    { projectId, number: 11, rank: 11, title: 'Labels', type: 'epic' as const, backlogSection: 'inbox' }
  ]).returning({ id: card.id })
  const cards = [
    { section: 'ready', epic: sprints, status: 'todo' as const },
    { section: 'ready', epic: sprints, status: 'in_progress' as const },
    { section: 'refined', epic: labels, status: 'todo' as const },
    { section: 'inbox', epic: undefined, status: 'in_progress' as const }
  ]
  const inProgressId = await statusIdOf(database, projectId, 'in_progress')
  await database.insert(card).values(cards.map(({ section, epic, status }, index) => ({
    projectId, number: index + 1, rank: index + 1, title: `Card ${index + 1}`, backlogSection: section, epicId: epic?.id, ...(status === 'in_progress' ? { statusId: inProgressId } : {})
  })))
  await page.setViewportSize({ width: 1280, height: 900 })
  const open = async (path: string) => {
    await page.goto(new URL(`/projects/${projectId}/${path}`, page.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(page)
  }
  return { page, open }
}

const keys = (numbers: number[]) => numbers.map(number => `${prefix}-${number}`)
const backlogKeys = (page: Page) => page.locator('[data-card-row]').evaluateAll(found => found.map(row => row.getAttribute('data-card-row')))
const boardKeys = (page: Page) => page.locator('[data-board-card]').evaluateAll(found => found.map(item => item.getAttribute('data-board-card')))
const params = (page: Page, key: string) => new URL(page.url()).searchParams.getAll(key)
const chips = (page: Page) => page.locator('[data-filter-chip]').evaluateAll(found => found.map(chip => chip.getAttribute('data-filter-chip')))

describe('filter cards by epic and status', { timeout: 60_000 }, async () => {
  await setupE2e()

  test('on the backlog: epics and statuses combine, in the URL, until cleared', async () => {
    const { page, open } = await seed()
    await open('backlog')

    await page.locator('[data-label-filter]').click()
    await page.locator('[data-epic-filter]').click()
    await page.locator(`[data-epic-filter-option="${prefix}-10"]`).click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2]))
    expect(params(page, 'epic')).toEqual([`${prefix}-10`])

    await page.locator('[data-status-filter]').click()
    expect(await page.locator('[data-status-filter-option]').evaluateAll(found => found.map(item => item.getAttribute('data-status-filter-option'))))
      .toEqual(['todo', 'in_progress'])
    await page.locator('[data-status-filter-option="in_progress"]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([2]))
    expect(params(page, 'status')).toEqual(['in_progress'])
    await page.keyboard.press('Escape')

    expect(await page.locator('[data-label-filter-count]').innerText()).toBe('2')
    expect(await page.locator('[data-filter-showing]').innerText()).toBe('Showing 1 of 4')
    // "with any of" belongs to labels alone.
    expect(await page.locator('[data-filter-summary]').innerText()).not.toMatch(/\bwith\b/)
    expect(await page.locator('[data-backlog-section="refined"]').count()).toBe(0)

    await reloadPage(page)
    expect(await backlogKeys(page)).toEqual(keys([2]))
    // Epic titles load client-only after hydration; until then the chip shows the key.
    await expect.poll(() => chips(page)).toEqual(['Epic: Sprints', 'Status: In progress'])

    await page.getByRole('button', { name: 'Remove filter Epic: Sprints' }).click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([2, 4]))
    expect(params(page, 'epic')).toEqual([])

    await page.locator('[data-filter-clear]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2, 3, 4]))
    expect(params(page, 'status')).toEqual([])
    expect(await page.locator('[data-filter-summary]').count()).toBe(0)
  })

  test('filters without a matching card show the empty state', async () => {
    const { page, open } = await seed()
    await open(`backlog?epic=${prefix}-11&status=in_progress`)

    const empty = page.locator('[data-search-empty]')
    expect(await empty.innerText()).toContain('No card in the backlog matches these filters.')
    await page.locator('[data-filter-clear-all]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2, 3, 4]))
  })

  test('on the board: the epic filter, and no status filter', async () => {
    const { page, open } = await seed()
    await open(`board?epic=${prefix}-10`)
    expect(await boardKeys(page)).toEqual(keys([1, 2]))

    await page.locator('[data-label-filter]').click()
    expect(await page.locator('[data-epic-filter]').count()).toBe(1)
    expect(await page.locator('[data-status-filter]').count()).toBe(0)
    await page.locator('[data-epic-filter]').click()
    await page.locator(`[data-epic-filter-option="${prefix}-10"]`).click()
    await expect.poll(() => params(page, 'epic')).toEqual([])
  })
})
