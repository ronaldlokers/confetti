import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { cardCustomFieldValue } from '~~/server/database/schema/card-custom-field-value'
import { customField, customFieldOption } from '~~/server/database/schema/custom-field'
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

// CF-1: Stage Applied, Salary 50000. CF-2: Stage Interview, Salary 80000. CF-3: no values. CF-4 is archived with Stage Interview.
async function seed(withFields = true) {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const cards = await database.insert(card).values([1, 2, 3, 4].map(number => ({
    projectId, number, rank: number, title: `Candidate ${number}`, backlogSection: 'ready' as const,
    archivedAt: number === 4 ? new Date() : null
  }))).returning({ id: card.id })
  let interview = ''
  let remoteId = ''
  if (withFields) {
    const [stage, salary, remote] = await database.insert(customField).values([
      { projectId, name: 'Stage', type: 'single_select' as const, position: 1 },
      { projectId, name: 'Salary', type: 'number' as const, position: 2 },
      { projectId, name: 'Remote', type: 'checkbox' as const, position: 3 }
    ]).returning({ id: customField.id })
    const options = await database.insert(customFieldOption).values([
      { fieldId: stage!.id, name: 'Applied', position: 1 },
      { fieldId: stage!.id, name: 'Interview', position: 2 }
    ]).returning({ id: customFieldOption.id })
    interview = options[1]!.id
    remoteId = remote!.id
    const value = (index: number, column: Partial<typeof cardCustomFieldValue.$inferInsert>) =>
      ({ projectId, cardId: cards[index]!.id, ...column }) as typeof cardCustomFieldValue.$inferInsert
    await database.insert(cardCustomFieldValue).values([
      value(0, { fieldId: stage!.id, optionId: options[0]!.id }),
      value(0, { fieldId: salary!.id, numberValue: '50000' }),
      value(1, { fieldId: stage!.id, optionId: interview }),
      value(1, { fieldId: salary!.id, numberValue: '80000' }),
      value(3, { fieldId: stage!.id, optionId: interview })
    ])
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  const open = async (path: string) => {
    await page.goto(new URL(`/projects/${projectId}/${path}`, page.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(page)
  }
  return { page, projectId, open, interview, remoteId }
}

const keys = (numbers: number[]) => numbers.map(number => `${prefix}-${number}`)
const backlogKeys = (page: Page) => page.locator('[data-card-row]').evaluateAll(found => found.map(row => row.getAttribute('data-card-row')))
const boardKeys = (page: Page) => page.locator('[data-board-card]').evaluateAll(found => found.map(item => item.getAttribute('data-board-card')))
const chips = (page: Page) => page.locator('[data-filter-chip]').evaluateAll(found => found.map(chip => chip.getAttribute('data-filter-chip')))

describe('filter cards by custom fields', { timeout: 90_000 }, async () => {
  await setupE2e()

  test('on the backlog: select and range filters combine, stay in the URL and clear', async () => {
    const { page, open } = await seed()
    await open('backlog')

    await page.locator('[data-label-filter]').click()
    await page.locator('[data-field-filter="Stage"]').click()
    await page.getByRole('checkbox', { name: 'Applied' }).click()
    await page.getByRole('checkbox', { name: 'Interview' }).click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2]))

    await page.locator('[data-field-filter="Salary"]').click()
    const from = page.locator('[data-field-filter-input="gte"]')
    await from.fill('60000')
    // Leaving From applies it. The re-render that follows must not wipe what is being typed into To.
    const to = page.locator('[data-field-filter-input="lte"]')
    await to.fill('90000')
    await expect.poll(() => backlogKeys(page)).toEqual(keys([2]))
    await waitForIdle(page)
    expect(await to.inputValue()).toBe('90000')

    await reloadPage(page)
    await expect.poll(() => chips(page)).toEqual(['Stage: Applied', 'Stage: Interview', 'Salary ≥ 60,000'])
    expect(await backlogKeys(page)).toEqual(keys([2]))

    await page.getByRole('button', { name: 'Remove filter Salary ≥ 60,000' }).click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2]))

    await page.locator('[data-filter-clear]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2, 3]))
    expect(new URL(page.url()).searchParams.getAll('field')).toEqual([])
  })

  test('narrows the board and the archived list, and follows a changed value', async () => {
    const { page, open, interview } = await seed()
    const [stage] = await database.select({ id: customFieldOption.fieldId }).from(customFieldOption).where(eq(customFieldOption.id, interview))
    const query = `field=${stage!.id}:is:${interview}`

    await open(`backlog?archived=1&${query}`)
    await expect.poll(() => page.locator('[data-archived-list] li').count()).toBe(1)

    await open(`board?${query}&card=${prefix}-2`)
    await expect.poll(() => boardKeys(page)).toEqual(keys([2]))
    await page.getByRole('button', { name: 'Stage: Interview', exact: true }).click()
    await page.getByRole('menuitemradio', { name: 'Applied' }).click()
    await expect.poll(() => boardKeys(page)).toEqual([])
  })

  test('a new card keeps the filters it matches and clears the ones that would hide it', async () => {
    const { page, open, interview, remoteId } = await seed()
    const add = async (title: string) => {
      await page.getByRole('button', { name: 'Add issue to Ready' }).click()
      await page.getByLabel('Title').fill(title)
      await page.getByLabel('Title').press('Enter')
      await page.getByRole('link', { name: new RegExp(title) }).waitFor()
      await waitForIdle(page)
    }
    const fields = () => new URL(page.url()).searchParams.getAll('field')

    // Never set counts as No, so the new card stays under the filter.
    await open(`backlog?field=${remoteId}:is:false`)
    await add('Unchecked')
    expect(fields()).toEqual([`${remoteId}:is:false`])

    const [stage] = await database.select({ id: customFieldOption.fieldId }).from(customFieldOption).where(eq(customFieldOption.id, interview))
    await open(`backlog?field=${stage!.id}:is:${interview}`)
    await add('Stageless')
    await expect.poll(fields).toEqual([])
  })

  test('a project without fields keeps its menu', async () => {
    const { page, open } = await seed(false)
    await open('backlog')
    await page.locator('[data-label-filter]').click()
    await page.locator('[data-kind-filter]').waitFor()
    await waitForIdle(page)
    expect(await page.locator('[data-field-filters]').count()).toBe(0)
  })

  test('a range field filters by overlap', async () => {
    const { page, projectId, open } = await seed(false)
    const [field] = await database.insert(customField).values({ projectId, name: 'Band', type: 'range', rangeOf: 'number', position: 1 }).returning({ id: customField.id })
    const cards = await database.select({ id: card.id, number: card.number }).from(card).where(eq(card.projectId, projectId))
    const idOf = (number: number) => cards.find(item => item.number === number)!.id
    await database.insert(cardCustomFieldValue).values([
      { projectId, cardId: idOf(1), fieldId: field!.id, numberRangeValue: '[10,20]' },
      { projectId, cardId: idOf(2), fieldId: field!.id, numberRangeValue: '[30,)' }
    ])
    await open('backlog')

    await page.locator('[data-label-filter]').click()
    await page.locator('[data-field-filter="Band"]').click()
    const from = page.locator('[data-field-filter-input="gte"]')
    await from.fill('25')
    await from.press('Enter')
    await expect.poll(() => backlogKeys(page)).toEqual(keys([2]))
    await from.fill('15')
    await from.press('Enter')
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2]))
    await reloadPage(page)
    await expect.poll(() => chips(page)).toEqual(['Band ≥ 15'])
  })
})
