import { describe, expect, test } from 'vitest'
import type { E2ePage as Page } from '~~/test/helpers/page'

import { card } from '~~/server/database/schema/card'
import { cardCustomFieldValue } from '~~/server/database/schema/card-custom-field-value'
import { customField, customFieldOption } from '~~/server/database/schema/custom-field'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { seedCardPage } from '~~/test/helpers/card-page'
import { waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// Fields in this order: Stage, Follow-up, Remote and Website show on cards, Salary does not; Referral is archived but still flagged.
// CF-1 holds a value for each; CF-2 holds none.
async function seed(query = '') {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const [stage, followUp, salary, remote, website, referral] = await database.insert(customField).values([
    { projectId, name: 'Stage', type: 'single_select', position: 1, showOnCard: true },
    { projectId, name: 'Follow-up', type: 'date', position: 2, showOnCard: true },
    { projectId, name: 'Salary', type: 'currency', currency: 'EUR', position: 3 },
    { projectId, name: 'Remote', type: 'checkbox', position: 4, showOnCard: true },
    { projectId, name: 'Website', type: 'url', position: 5, showOnCard: true },
    { projectId, name: 'Referral', type: 'text', position: 6, archivedAt: new Date(), showOnCard: true }
  ]).returning({ id: customField.id })
  const options = await database.insert(customFieldOption).values([
    { fieldId: stage!.id, name: 'Applied', position: 1 },
    { fieldId: stage!.id, name: 'Interview', position: 2 }
  ]).returning({ id: customFieldOption.id })
  const cards = await database.insert(card).values([1, 2].map(number => ({
    projectId, number, rank: number, title: `Candidate ${number}`, backlogSection: 'ready' as const
  }))).returning({ id: card.id })
  const value = (column: Partial<typeof cardCustomFieldValue.$inferInsert>) => ({ projectId, cardId: cards[0]!.id, ...column }) as typeof cardCustomFieldValue.$inferInsert
  await database.insert(cardCustomFieldValue).values([
    value({ fieldId: website!.id, textValue: 'https://www.example.com/careers/1234' }),
    value({ fieldId: salary!.id, numberValue: '62000' }),
    value({ fieldId: stage!.id, optionId: options[0]!.id }),
    value({ fieldId: followUp!.id, dateValue: '2026-12-28' }),
    value({ fieldId: remote!.id, booleanValue: true }),
    value({ fieldId: referral!.id, textValue: 'A friend' })
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(`/projects/${projectId}/board${query}`, page.url()).href, { waitUntil: 'hydration' })
  await boardCard(page, 1).waitFor()
  return { page }
}

const boardCard = (page: Page, number: number) => page.locator(`[data-board-card="${prefix}-${number}"]`)
const chips = (page: Page, number: number) => boardCard(page, number).locator('[data-board-field]')
  .evaluateAll(els => els.map(el => [el.getAttribute('data-board-field'), [...el.querySelectorAll('span')].map(part => part.textContent!.trim()).filter(Boolean).join('|'), el.getAttribute('title')]))

describe('custom fields on board cards', { timeout: 90_000 }, async () => {
  await setupE2e()

  test('shows the values of the chosen fields in field order, without unselected or archived fields', async () => {
    const { page } = await seed()
    expect(await chips(page, 1)).toEqual([
      ['Stage', 'Stage|Applied', 'Stage: Applied'],
      ['Follow-up', 'Follow-up|Dec 28, 2026', 'Follow-up: Dec 28, 2026'],
      ['Remote', 'Remote|: yes', 'Remote: Yes'],
      ['Website', 'Website|example.com', 'Website: https://www.example.com/careers/1234']
    ])
    expect(await boardCard(page, 1).getByRole('group', { name: 'Fields' }).isVisible()).toBe(true)
    // An issue without values keeps its layout: no empty chip row.
    expect(await boardCard(page, 2).locator('[data-board-card-fields]').count()).toBe(0)
    expect(await boardCard(page, 1).textContent()).not.toContain('62,000')
    expect(await boardCard(page, 1).textContent()).not.toContain('A friend')
  })

  test('a value changed in the side panel updates the board card', async () => {
    const { page } = await seed(`?card=${prefix}-1`)
    await page.locator('[data-card-detail]').waitFor()
    await page.getByRole('button', { name: 'Stage: Applied' }).click()
    await page.getByRole('menuitemradio', { name: 'Interview' }).click()
    await expect.poll(() => chips(page, 1).then(items => items[0])).toEqual(['Stage', 'Stage|Interview', 'Stage: Interview'])
    await page.getByRole('button', { name: 'Stage: Interview' }).click()
    await page.getByRole('menuitem', { name: 'Clear stage' }).click()
    await expect.poll(() => chips(page, 1).then(items => items.map(item => item[0]))).toEqual(['Follow-up', 'Remote', 'Website'])
    await waitForIdle(page)
  })
})
