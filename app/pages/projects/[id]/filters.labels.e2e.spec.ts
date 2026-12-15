import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { cardLabel, label } from '~~/server/database/schema/label'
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

// Ready: CF-1 (api, todo), CF-2 (ui, in progress). Refined: CF-3 (the archived "old"). Inbox: CF-4 (none), CF-5 (api, ui).
// "infra" is on no card; the archived "gone" is on no card, so it is no filter.
async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const sections = ['ready', 'ready', 'refined', 'inbox', 'inbox']
  const cards = await database.insert(card).values(sections.map((backlogSection, index) => ({
    projectId, number: index + 1, rank: index + 1, title: `Card ${index + 1}`, backlogSection,
    status: index === 1 ? 'in_progress' as const : 'todo' as const
  }))).returning({ id: card.id, number: card.number })
  const cardId = (number: number) => cards.find(row => row.number === number)!.id
  const [api, ui, old, infra] = await database.insert(label).values([
    { projectId, name: 'api', color: 'orange' },
    { projectId, name: 'ui', color: 'teal' },
    { projectId, name: 'old', color: 'slate', archivedAt: new Date() },
    { projectId, name: 'infra', color: 'blue' },
    { projectId, name: 'gone', color: 'red', archivedAt: new Date() }
  ]).returning({ id: label.id })
  await database.insert(cardLabel).values([
    { projectId, cardId: cardId(1), labelId: api!.id },
    { projectId, cardId: cardId(2), labelId: ui!.id },
    { projectId, cardId: cardId(3), labelId: old!.id },
    { projectId, cardId: cardId(5), labelId: api!.id },
    { projectId, cardId: cardId(5), labelId: ui!.id }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  const open = async (path: string) => {
    await page.goto(new URL(`/projects/${projectId}/${path}`, page.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(page)
  }
  return { page, open, ids: { api: api!.id, ui: ui!.id, old: old!.id, infra: infra!.id } }
}

const keys = (numbers: number[]) => numbers.map(number => `${prefix}-${number}`)
const backlogKeys = (page: Page) => page.locator('[data-card-row]').evaluateAll(found => found.map(row => row.getAttribute('data-card-row')))
const boardKeys = (page: Page) => page.locator('[data-board-card]').evaluateAll(found => found.map(item => item.getAttribute('data-board-card')))
const labelParams = (page: Page) => new URL(page.url()).searchParams.getAll('label')
const sectionCount = (page: Page, section: string) =>
  page.locator(`[data-backlog-section="${section}"] [data-section-header] span.tabular-nums`).innerText()

describe('filter cards by label', { timeout: 60_000 }, async () => {
  await setupE2e()

  test('on the backlog: any of the labels, in the URL, hiding sections without a match, until cleared', async () => {
    const { page, open, ids } = await seed()
    await open('backlog')

    await page.locator('[data-label-filter]').click()
    const options = page.locator('[data-label-filter-option]')
    expect(await options.evaluateAll(found => found.map(item => (item as HTMLElement).innerText.replace(/\s+/g, ' ').trim())))
      .toEqual(['api', 'infra', 'old Archived', 'ui'])
    await page.locator('[data-label-filter-option="api"]').click()
    await page.locator('[data-label-filter-option="ui"]').click()
    await expect.poll(() => labelParams(page)).toEqual([ids.api, ids.ui])
    await page.keyboard.press('Escape')

    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2, 5]))
    expect(await page.locator('[data-backlog-section="refined"]').count()).toBe(0)
    expect(await sectionCount(page, 'ready')).toBe('2 of 2')
    expect(await sectionCount(page, 'inbox')).toBe('1 of 2')
    expect(await page.locator('[data-filter-showing]').innerText()).toBe('Showing 3 of 5')
    expect(await page.locator('[data-filter-summary]').innerText()).toContain('with any of')
    expect(await page.locator('[data-label-filter-count]').innerText()).toBe('2')
    expect(await page.locator('[data-card-row][draggable="true"]').count()).toBe(0)

    await reloadPage(page)
    expect(await backlogKeys(page)).toEqual(keys([1, 2, 5]))
    expect(await page.locator('[data-filter-chip]').evaluateAll(found => found.map(chip => chip.getAttribute('data-filter-chip'))))
      .toEqual(['api', 'ui'])

    await page.getByRole('button', { name: 'Remove filter ui' }).click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 5]))
    expect(labelParams(page)).toEqual([ids.api])

    await page.locator('[data-filter-clear]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2, 3, 4, 5]))
    expect(labelParams(page)).toEqual([])
    expect(await page.locator('[data-filter-summary]').count()).toBe(0)
  })

  test('an archived label still filters, and a label on no card shows the empty state', async () => {
    const { page, open, ids } = await seed()
    await open(`backlog?label=${ids.old}`)
    expect(await backlogKeys(page)).toEqual(keys([3]))

    await open(`backlog?label=${ids.infra}`)
    const empty = page.locator('[data-search-empty]')
    expect(await empty.innerText()).toContain('No cards match')
    expect(await empty.innerText()).toContain('No card in the backlog has the label infra.')
    await page.locator('[data-filter-clear-all]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2, 3, 4, 5]))
  })

  test('on the board: the same filter, with "No matching cards" in a column left empty', async () => {
    const { page, open, ids } = await seed()
    await open(`board?label=${ids.api}`)

    expect(await boardKeys(page)).toEqual(keys([1]))
    expect(await page.locator('[data-board-column="in_progress"]').innerText()).toContain('No matching cards')
    expect(await page.locator('[data-filter-showing]').innerText()).toBe('Showing 1 of 2')

    await page.locator('[data-label-filter]').click()
    await page.locator('[data-label-filter-option="ui"]').click()
    await expect.poll(() => boardKeys(page)).toEqual(keys([1, 2]))
    expect(labelParams(page)).toEqual([ids.api, ids.ui])
  })
})
