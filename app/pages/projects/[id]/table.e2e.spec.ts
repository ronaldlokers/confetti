import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { cardCustomFieldValue } from '~~/server/database/schema/card-custom-field-value'
import { customField } from '~~/server/database/schema/custom-field'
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

// CF-1 … CF-`count`, titled "Card n"; CF-1 has Hours 4.
async function seed(count: number) {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const cards = count
    ? await database.insert(card).values(Array.from({ length: count }, (_, index) => ({
        projectId, number: index + 1, rank: index + 1, title: `Card ${index + 1}`, backlogSection: 'ready' as const
      }))).returning({ id: card.id, number: card.number })
    : []
  const [hours] = await database.insert(customField).values({ projectId, name: 'Hours', type: 'number', position: 1 }).returning()
  const first = cards.find(item => item.number === 1)
  if (first) await database.insert(cardCustomFieldValue).values({ projectId, cardId: first.id, fieldId: hours!.id, numberValue: '4' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(`/projects/${projectId}/table`, page.url()).href, { waitUntil: 'hydration' })
  await waitForIdle(page)
  return { page, projectId }
}

const keys = (numbers: number[]) => numbers.map(number => `${prefix}-${number}`)
const rowKeys = (page: Page) => page.locator('[data-table-row]').evaluateAll(found => found.map(row => row.getAttribute('data-table-row')))
const headers = (page: Page) => page.locator('[data-table-sort]').evaluateAll(found => found.map(item => item.getAttribute('data-table-sort')))

describe('project table', { timeout: 60_000 }, async () => {
  await setupE2e()

  test('pages, sorts and chooses columns, remembered after a reload', async () => {
    const { page } = await seed(52)
    expect(await headers(page)).toEqual(['Key', 'Title', 'Status', 'Section', 'Priority', 'Estimate', 'Due date', 'Hours'])
    expect(await rowKeys(page)).toEqual(keys(Array.from({ length: 50 }, (_, index) => index + 1)))
    expect(await page.locator(`[data-table-row="${prefix}-1"] [data-table-cell="Hours"]`).innerText()).toBe('4')

    expect(await page.locator('[data-table-count]').innerText()).toBe('Showing 50 of 52 issues')
    await page.locator('[data-table-more]').click()
    await expect.poll(async () => (await rowKeys(page)).length).toBe(52)
    expect(await page.locator('[data-table-more]').count()).toBe(0)

    // Ascending first, then the other way round.
    await page.locator('[data-table-sort="Key"]').click()
    await expect.poll(async () => (await rowKeys(page))[0]).toBe(`${prefix}-52`)

    await page.locator('[data-table-columns]').click()
    await page.locator('[data-table-column-option="Priority"]').click()
    await page.keyboard.press('Escape')
    await expect.poll(() => headers(page)).not.toContain('Priority')

    await reloadPage(page)
    expect(await headers(page)).toEqual(['Key', 'Title', 'Status', 'Section', 'Estimate', 'Due date', 'Hours'])
    expect((await rowKeys(page))[0]).toBe(`${prefix}-52`)

    await page.locator('[data-table-columns]').click()
    await page.locator('[data-table-columns-reset]').click()
    await expect.poll(() => headers(page)).toContain('Priority')
  })

  test('searches, filters, opens the card beside it and switches to the list', async () => {
    const { page } = await seed(3)

    await page.locator('[data-table-search]').fill('card 2')
    await expect.poll(() => rowKeys(page)).toEqual(keys([2]))
    await page.locator('[data-table-search]').fill('nothing')
    await expect.poll(() => page.locator('[data-table-empty]').innerText()).toContain('No issues match these filters')
    await page.locator('[data-table-clear]').click()
    await expect.poll(() => rowKeys(page)).toEqual(keys([1, 2, 3]))

    // The section filter narrows the rows, shows a chip, and stays off the list.
    expect(await page.locator(`[data-table-row="${prefix}-1"] [data-table-cell="Section"]`).innerText()).toBe('Ready')
    await page.locator('[data-label-filter]').click()
    await page.locator('[data-section-filter]').click()
    await page.locator('[data-section-filter-option="Inbox"]').click()
    await expect.poll(() => rowKeys(page)).toEqual([])
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect.poll(() => page.locator('[data-filter-chip="Section: Inbox"]').count()).toBe(1)
    const list = page.locator('[data-view-switcher]').getByRole('link', { name: 'List' })
    expect(await list.getAttribute('href')).not.toContain('section')
    await page.locator('[data-filter-chip="Section: Inbox"] button').click()
    await expect.poll(() => rowKeys(page)).toEqual(keys([1, 2, 3]))
    await expect.poll(() => page.locator('[data-table-count]').innerText()).toBe('Showing 3 of 3 issues')

    // A change in the side panel shows in the row.
    await page.locator(`[data-table-row="${prefix}-2"] [data-table-cell="Section"]`).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe(`${prefix}-2`)
    await page.locator('[data-card-panel-docked], [role="dialog"]').getByRole('button', { name: /^Priority/ }).click()
    await page.getByRole('menuitemradio', { name: 'Urgent' }).click()
    await expect.poll(() => page.locator(`[data-table-row="${prefix}-2"] [data-table-cell="Priority"]`).textContent()).toContain('Urgent')

    await page.locator('[data-view-switcher]').getByRole('link', { name: 'List' }).click()
    await waitForIdle(page)
    expect(new URL(page.url()).pathname).toMatch(/\/backlog$/)
    await page.locator('[data-view-switcher]').getByRole('link', { name: 'Table' }).click()
    await waitForIdle(page)
    expect(await rowKeys(page)).toEqual(keys([1, 2, 3]))
  })

  test('edits a range in its cell', async () => {
    const { page, projectId } = await seed(1)
    await database.insert(customField).values({ projectId, name: 'Band', type: 'range', rangeOf: 'number', position: 2 })
    await reloadPage(page)
    const cell = page.locator(`[data-table-row="${prefix}-1"] [data-table-cell="Band"]`)
    await cell.click()
    await page.getByRole('spinbutton', { name: 'Band, from' }).fill('5')
    await page.getByRole('spinbutton', { name: 'Band, to' }).fill('9')
    await page.getByRole('spinbutton', { name: 'Band, to' }).press('Enter')
    await waitForIdle(page)
    await expect.poll(() => cell.innerText()).toBe('5 – 9')
  })

  test('edits cells with the keyboard, and an edited row keeps its place', async () => {
    const { page, projectId } = await seed(3)
    const cell = (number: number, column: string) => page.locator(`[data-table-row="${prefix}-${number}"] [data-table-cell="${column}"]`)
    const focused = () => page.evaluate(() => [
      document.activeElement?.closest('[data-table-row]')?.getAttribute('data-table-row'),
      document.activeElement?.getAttribute('data-table-cell')
    ])
    await page.locator('[data-table-sort="Hours"]').click()
    await waitForIdle(page)
    expect(await rowKeys(page)).toEqual(keys([1, 2, 3]))

    // Type a value: it is saved, the row does not move to the new sort position, and focus is back on the cell.
    await cell(1, 'Hours').focus()
    await page.keyboard.press('Enter')
    const input = page.getByRole('spinbutton', { name: 'Hours' })
    await input.fill('9')
    await input.press('Enter')
    await waitForIdle(page)
    await expect.poll(focused).toEqual([`${prefix}-1`, 'Hours'])
    await cell(2, 'Hours').click()
    await page.getByRole('spinbutton', { name: 'Hours' }).fill('1')
    await page.getByRole('spinbutton', { name: 'Hours' }).press('Enter')
    await waitForIdle(page)
    expect(await rowKeys(page)).toEqual(keys([1, 2, 3]))
    expect(await cell(1, 'Hours').innerText()).toBe('9')

    // Escape leaves the value alone.
    await cell(1, 'Hours').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('spinbutton', { name: 'Hours' }).fill('7')
    await page.getByRole('spinbutton', { name: 'Hours' }).press('Escape')
    await expect.poll(focused).toEqual([`${prefix}-1`, 'Hours'])
    expect(await cell(1, 'Hours').innerText()).toBe('9')

    // Arrows move between cells; Enter on a choice opens its menu.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowLeft')
    expect(await focused()).toEqual([`${prefix}-2`, 'Due date'])
    await cell(2, 'Priority').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitemradio', { name: 'Urgent' }).click()
    await waitForIdle(page)
    expect(await cell(2, 'Priority').textContent()).toContain('Urgent')
    await cell(3, 'Status').click()
    await page.getByRole('menuitemcheckbox', { name: 'Done' }).click()
    await waitForIdle(page)
    await expect.poll(() => cell(3, 'Status').innerText()).toContain('Done')
    // Editing a cell does not open the card.
    expect(new URL(page.url()).searchParams.get('card')).toBeNull()

    // The next sort change reads the order anew, from the saved values.
    await page.locator('[data-table-sort="Hours"]').click()
    await waitForIdle(page)
    await expect.poll(() => rowKeys(page)).toEqual(keys([1, 2, 3]))
    await page.locator('[data-table-sort="Hours"]').click()
    await waitForIdle(page)
    await expect.poll(() => rowKeys(page)).toEqual(keys([2, 1, 3]))

    // A phone edits in a bottom sheet.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(new URL(`/projects/${projectId}/table`, page.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(page)
    await cell(1, 'Hours').click()
    await page.getByRole('dialog').getByRole('spinbutton', { name: 'Hours' }).fill('12')
    await page.locator('[data-table-save]').click()
    await waitForIdle(page)
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    expect(await cell(1, 'Hours').innerText()).toBe('12')

    await cell(1, 'Hours').click()
    await page.locator('[data-table-clear]').click()
    await waitForIdle(page)
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    expect(await cell(1, 'Hours').innerText()).toContain('–')
  })

  test('an empty project offers a new issue, and a phone pins key and title', async () => {
    const { page } = await seed(0)
    await page.locator('[data-table-new-issue]').click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(1)
    await page.keyboard.press('Escape')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('[data-table-columns]').click()
    await expect.poll(() => page.getByRole('dialog').innerText()).toContain('Key and title')
  })
})
