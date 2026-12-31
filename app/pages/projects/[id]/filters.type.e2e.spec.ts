import { describe, expect, test } from 'vitest'

import { resolveMainTypeId } from '#server/services/cards/card-type'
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

// Ready: CF-1 (story), CF-2 (bug). Refined: CF-3 (issue). Inbox: CF-4 (bug).
async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const cards = [
    { section: 'ready', issueKind: 'story' as const },
    { section: 'ready', issueKind: 'bug' as const },
    { section: 'refined', issueKind: null },
    { section: 'inbox', issueKind: 'bug' as const }
  ]
  const [storyId, bugId, issueId] = await Promise.all((['story', 'bug', null] as const).map(kind => resolveMainTypeId(database, projectId, { kind })))
  const typeIds = { story: storyId!, bug: bugId!, issue: issueId! }
  await database.insert(card).values(cards.map(({ section, issueKind }, index) => ({
    projectId, number: index + 1, rank: index + 1, title: `Card ${index + 1}`, backlogSection: section, typeId: typeIds[issueKind ?? 'issue']
  })))
  await page.setViewportSize({ width: 1280, height: 900 })
  const open = async (path: string) => {
    await page.goto(new URL(`/projects/${projectId}/${path}`, page.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(page)
  }
  return { page, open, ...typeIds }
}

const keys = (numbers: number[]) => numbers.map(number => `${prefix}-${number}`)
const backlogKeys = (page: Page) => page.locator('[data-card-row]').evaluateAll(found => found.map(row => row.getAttribute('data-card-row')))
const boardKeys = (page: Page) => page.locator('[data-board-card]').evaluateAll(found => found.map(item => item.getAttribute('data-board-card')))
const params = (page: Page) => new URL(page.url()).searchParams.getAll('cardType')
const chips = (page: Page) => page.locator('[data-filter-chip]').evaluateAll(found => found.map(chip => chip.getAttribute('data-filter-chip')))

describe('filter cards by type', { timeout: 60_000 }, async () => {
  await setupE2e()

  test('on the backlog: types combine, in the URL, until cleared', async () => {
    const { page, open, bug } = await seed()
    await open('backlog')

    await page.locator('[data-label-filter]').click()
    await page.locator('[data-type-filter]').click()
    await page.locator('[data-type-filter-option="Bug"]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([2, 4]))
    expect(params(page)).toEqual([bug])

    await page.locator('[data-type-filter-option="Issue"]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([2, 3, 4]))
    await page.keyboard.press('Escape')
    expect(await page.locator('[data-label-filter-count]').innerText()).toBe('2')

    await reloadPage(page)
    expect(await backlogKeys(page)).toEqual(keys([2, 3, 4]))
    expect(await chips(page)).toEqual(['Type: Bug', 'Type: Issue'])

    await page.getByRole('button', { name: 'Remove filter Type: Bug' }).click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([3]))

    await page.locator('[data-filter-clear]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2, 3, 4]))
    expect(params(page)).toEqual([])
  })

  test('on the board: the type filter narrows the cards', async () => {
    const { page, open, story } = await seed()
    await open(`board?cardType=${story}`)
    expect(await boardKeys(page)).toEqual(keys([1]))
  })
})
