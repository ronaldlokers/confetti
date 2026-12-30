import { eq } from 'drizzle-orm'
import type { Locator } from 'playwright-core'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { cardCustomFieldValue } from '~~/server/database/schema/card-custom-field-value'
import { customField, customFieldOption } from '~~/server/database/schema/custom-field'
import { project } from '~~/server/database/schema/project'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { type E2ePage, reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

type Seed = { name: string, type: typeof customField.$inferInsert.type, currency?: string, rangeOf?: 'date' | 'number' | 'currency', archived?: boolean, options?: string[] }

// Fields in the given order, on a project with one issue, and the issue's page open.
// Empty fields wait behind one button.
async function showEmptyFields(page: E2ePage) {
  await waitForIdle(page)
  const toggle = page.locator('[data-show-empty-fields][aria-expanded="false"]')
  if (await toggle.count()) await toggle.click()
}

async function reload(page: E2ePage) {
  await reloadPage(page)
  await showEmptyFields(page)
}

async function seed(fields: Seed[], { timezoneId, path = '/cards/{key}', archiveProject = false }: { timezoneId?: string, path?: string, archiveProject?: boolean } = {}) {
  const prefix = uniquePrefix()
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix, context: { timezoneId } })
  const ids: Record<string, string> = {}
  for (const [index, field] of fields.entries()) {
    const [created] = await database.insert(customField).values({
      projectId, name: field.name, type: field.type, currency: field.currency, rangeOf: field.rangeOf, position: index + 1, archivedAt: field.archived ? new Date() : undefined
    }).returning({ id: customField.id })
    ids[field.name] = created!.id
    if (field.options) {
      await database.insert(customFieldOption).values(field.options.map((name, position) => ({ fieldId: created!.id, name, position: position + 1 })))
    }
  }
  const [issue] = await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Candidate', backlogSection: 'refined' }).returning({ id: card.id })
  const key = `${prefix}-1`
  const visit = async () => {
    await page.goto(new URL(path.replace('{key}', key).replace('{project}', projectId), page.url()).href, { waitUntil: 'hydration' })
    await page.locator('[data-card-detail]').waitFor()
    await showEmptyFields(page)
  }
  const setValue = (name: string, value: Partial<typeof cardCustomFieldValue.$inferInsert>) =>
    database.insert(cardCustomFieldValue).values({ projectId, cardId: issue!.id, fieldId: ids[name]!, ...value })
  if (archiveProject) await database.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId))
  return { page, projectId, key, visit, setValue }
}

// An assertion (not a wait), so a missing element fails with a plain mismatch.
const visible = (locator: Locator) => expect.poll(() => locator.isVisible(), { timeout: 10_000 }).toBe(true)

// What the card detail API holds, by field name.
async function stored(page: E2ePage, key: string) {
  const response = await page.context().request.fetch(new URL(`/api/v1/cards/${key}`, page.url()).href)
  const detail = await response.json() as { customFields?: Array<{ name: string, value: unknown }> }
  return Object.fromEntries((detail.customFields ?? []).map(item => [item.name, item.value]))
}

describe('custom field values on an issue', async () => {
  await setupE2e()

  test('a project without active fields shows no Fields block', { timeout: 60_000 }, async () => {
    const { page, visit } = await seed([{ name: 'Referral', type: 'text', archived: true }])
    await visit()
    await waitForIdle(page)
    expect(await page.locator('[data-card-custom-fields]').count()).toBe(0)
    expect(await page.getByRole('heading', { name: 'Fields', exact: true }).count()).toBe(0)
    expect(await page.getByRole('link', { name: 'Manage fields' }).count()).toBe(0)
  })

  test('shows active fields in project order and hides an archived field that holds a value', { timeout: 60_000 }, async () => {
    const { page, projectId, visit, setValue } = await seed([
      { name: 'Location', type: 'text' },
      { name: 'Referral', type: 'text', archived: true },
      { name: 'Hours', type: 'number' },
      { name: 'Posting', type: 'url' }
    ])
    await setValue('Referral', { textValue: 'Secret' })
    await setValue('Hours', { numberValue: '36' })
    await visit()
    await visible(page.getByRole('button', { name: 'Hours: 36' }))
    const block = page.locator('[data-card-custom-fields]')
    expect(await block.locator('dt').allInnerTexts()).toEqual(['Location', 'Hours', 'Posting'])
    expect(await page.getByText('Secret').count()).toBe(0)
    expect(await page.getByRole('link', { name: 'Manage fields' }).getAttribute('href')).toBe(`/projects/${projectId}/settings?tab=fields`)
    // Valid HTML: a description list holds only dt and dd, or divs that hold only dt and dd.
    const strays = await page.locator('[data-card-fields]').evaluate(root => [...root.querySelectorAll('dl > *, dl > div > *')]
      .filter(child => !['DT', 'DD'].includes(child.tagName) && !(child.tagName === 'DIV' && child.parentElement!.tagName === 'DL'))
      .map(child => child.tagName))
    expect(strays).toEqual([])
  })

  test('keeps empty fields behind one button, and a cleared field stays listed', { timeout: 60_000 }, async () => {
    const { page, visit, setValue } = await seed([{ name: 'Location', type: 'text' }, { name: 'Hours', type: 'number' }, { name: 'Ref', type: 'text' }])
    await setValue('Hours', { numberValue: '36' })
    await visit()
    const labels = () => page.locator('[data-card-custom-fields] dt').allInnerTexts()
    const toggle = page.locator('[data-show-empty-fields]')
    // The visit helper opened them: close first.
    expect(await labels()).toEqual(['Location', 'Hours', 'Ref'])
    await toggle.click()
    expect(await labels()).toEqual(['Hours'])
    expect(await toggle.innerText()).toBe('Show 2 empty fields')

    await page.getByRole('button', { name: 'Hours: 36' }).click()
    await page.getByRole('spinbutton', { name: 'Hours', exact: true }).fill('')
    await page.getByRole('spinbutton', { name: 'Hours', exact: true }).press('Enter')
    await visible(page.getByRole('button', { name: 'Set Hours' }))
    expect(await labels()).toEqual(['Hours'])
  })

  test('saves and clears text and number values, zero included, across reload', { timeout: 90_000 }, async () => {
    const { page, key, visit } = await seed([{ name: 'Location', type: 'text' }, { name: 'Hours', type: 'number' }])
    await visit()
    const location = page.getByRole('textbox', { name: 'Location', exact: true })
    await page.getByRole('button', { name: 'Set Location' }).click()
    await location.fill('Utrecht')
    await location.press('Enter')
    // The sidebar follows the save without a reload.
    await visible(page.getByRole('button', { name: 'Location: Utrecht' }))
    const hours = page.getByRole('spinbutton', { name: 'Hours', exact: true })
    await page.getByRole('button', { name: 'Set Hours' }).click()
    await hours.fill('0')
    await hours.press('Enter')
    await visible(page.getByRole('button', { name: 'Hours: 0' }))
    await reload(page)
    await visible(page.getByRole('button', { name: 'Location: Utrecht' }))
    await visible(page.getByRole('button', { name: 'Hours: 0' }))
    expect(await stored(page, key)).toEqual({ Location: 'Utrecht', Hours: 0 })

    await page.getByRole('button', { name: 'Location: Utrecht' }).click()
    await location.fill('')
    await location.press('Enter')
    await visible(page.getByRole('button', { name: 'Set Location' }))
    await page.getByRole('button', { name: 'Hours: 0' }).click()
    await hours.fill('32.5')
    await hours.press('Enter')
    await visible(page.getByRole('button', { name: 'Hours: 32.5' }))
    await reload(page)
    await visible(page.getByRole('button', { name: 'Set Location' }))
    await visible(page.getByRole('button', { name: 'Hours: 32.5' }))
    expect(await stored(page, key)).toEqual({ Hours: 32.5 })

    await page.getByRole('button', { name: 'Set Location' }).click()
    await location.fill('x'.repeat(501))
    await visible(page.getByRole('alert').filter({ hasText: 'Keep it under 500 characters.' }))
    await location.press('Escape')
    await visible(page.getByRole('button', { name: 'Set Location' }))
  })

  test('an invalid URL shows the error and is not saved', { timeout: 60_000 }, async () => {
    const { page, key, visit } = await seed([{ name: 'Posting', type: 'url' }])
    await visit()
    const posting = page.getByRole('textbox', { name: 'Posting', exact: true })
    await page.getByRole('button', { name: 'Set Posting' }).click()
    await posting.fill('brightwater jobs')
    await posting.press('Enter')
    await visible(page.getByRole('alert').filter({ hasText: 'Enter a full link, starting with https://.' }))
    expect(await posting.getAttribute('aria-invalid')).toBe('true')
    // Leaving a link without a scheme alone does not add one either.
    await posting.fill('brightwater.example/jobs/4127')
    await posting.press('Enter')
    await visible(page.getByRole('alert').filter({ hasText: 'Enter a full link, starting with https://.' }))
    await waitForIdle(page)
    expect(await stored(page, key)).toEqual({})
    await reload(page)
    await visible(page.getByRole('button', { name: 'Set Posting' }))

    await page.getByRole('button', { name: 'Set Posting' }).click()
    await posting.fill('https://brightwater.example/jobs/4127')
    await posting.press('Enter')
    await visible(page.getByRole('button', { name: 'Edit Posting: brightwater.example/jobs/4127' }))
    expect(await page.getByRole('link', { name: 'Open Posting in a new tab' }).getAttribute('href')).toBe('https://brightwater.example/jobs/4127')
    expect(await stored(page, key)).toEqual({ Posting: 'https://brightwater.example/jobs/4127' })
  })

  test('saves a precise currency amount in the UI locale and rejects a malformed one', { timeout: 60_000 }, async () => {
    const { page, key, visit } = await seed([{ name: 'Offer', type: 'currency', currency: 'EUR' }])
    await visit()
    const offer = page.getByRole('textbox', { name: 'Offer in EUR', exact: true })
    await page.getByRole('button', { name: 'Set Offer' }).click()
    await offer.fill('62k')
    await offer.press('Enter')
    await visible(page.getByRole('alert').filter({ hasText: 'Enter an amount, like 62,000.50.' }))
    await offer.fill('62,000.50')
    await offer.press('Enter')
    await visible(page.getByRole('button', { name: 'Offer: €62,000.50' }))
    await reload(page)
    await page.getByRole('button', { name: 'Offer: €62,000.50' }).click()
    expect(await offer.inputValue()).toBe('62000.50')
    expect(Number((await stored(page, key)).Offer)).toBe(62000.5)
    await offer.fill('62000')
    await offer.press('Enter')
    await visible(page.getByRole('button', { name: 'Offer: €62,000' }))
    await page.getByRole('button', { name: 'Offer: €62,000' }).click()
    await offer.fill('')
    await offer.press('Enter')
    await visible(page.getByRole('button', { name: 'Set Offer' }))
    await reload(page)
    await visible(page.getByRole('button', { name: 'Set Offer' }))
    expect(await stored(page, key)).toEqual({})
  })

  test('a date range saves both ends together, refuses a reversed one and takes an open end', { timeout: 90_000 }, async () => {
    const { page, key, visit } = await seed([{ name: 'Notice', type: 'range', rangeOf: 'date' }])
    await visit()
    const from = page.getByLabel('Notice, from', { exact: true })
    const to = page.getByLabel('Notice, to', { exact: true })
    await page.getByRole('button', { name: 'Set Notice' }).click()
    await from.fill('2031-03-05')
    // Moving on to To keeps the editor open with From unsaved.
    await to.focus()
    await to.fill('2031-03-01')
    await to.press('Enter')
    await visible(page.getByRole('alert').filter({ hasText: 'From cannot be greater than to.' }))
    expect(await stored(page, key)).toEqual({})
    await to.fill('2031-04-07')
    await to.press('Enter')
    await visible(page.getByRole('button', { name: 'Notice: Mar 5, 2031 – Apr 7, 2031' }))
    await reload(page)
    await page.getByRole('button', { name: 'Notice: Mar 5, 2031 – Apr 7, 2031' }).click()
    expect(await from.inputValue()).toBe('2031-03-05')
    expect(await to.inputValue()).toBe('2031-04-07')
    expect((await stored(page, key)).Notice).toEqual({ from: '2031-03-05', to: '2031-04-07' })

    await from.fill('')
    await from.press('Enter')
    await visible(page.getByRole('button', { name: 'Notice: Until Apr 7, 2031' }))
    await visible(page.getByText('to Until Apr 7, 2031'))
    await page.getByRole('button', { name: 'Notice: Until Apr 7, 2031' }).click()
    await page.getByRole('button', { name: 'Clear notice' }).click()
    await visible(page.getByRole('button', { name: 'Set Notice' }))
    await reload(page)
    expect(await stored(page, key)).toEqual({})
  })

  for (const timezoneId of ['Pacific/Auckland', 'America/Los_Angeles']) {
    test(`a date stays the same calendar day across reload in ${timezoneId}`, { timeout: 60_000 }, async () => {
      const { page, key, visit } = await seed([{ name: 'Follow-up', type: 'date' }], { timezoneId })
      await visit()
      const date = page.getByLabel('Follow-up', { exact: true })
      await page.getByRole('button', { name: 'Set Follow-up' }).click()
      await date.fill('2031-03-05')
      await date.press('Enter')
      await visible(page.getByRole('button', { name: 'Follow-up: Mar 5, 2031' }))
      await reload(page)
      await visible(page.getByRole('button', { name: 'Follow-up: Mar 5, 2031' }))
      expect(await stored(page, key)).toEqual({ 'Follow-up': '2031-03-05' })

      await page.getByRole('button', { name: 'Follow-up: Mar 5, 2031' }).click()
      await page.getByRole('button', { name: 'Clear follow-up' }).click()
      await visible(page.getByRole('button', { name: 'Set Follow-up' }))
      await reload(page)
      await visible(page.getByRole('button', { name: 'Set Follow-up' }))
      expect(await stored(page, key)).toEqual({})
    })
  }

  test('unchecking a checkbox stores false, which differs from never set', { timeout: 60_000 }, async () => {
    const { page, key, visit } = await seed([{ name: 'Remote', type: 'checkbox' }])
    await visit()
    const remote = page.getByRole('checkbox', { name: 'Remote', exact: true })
    await remote.waitFor()
    expect(await remote.isChecked()).toBe(false)
    expect(await page.locator('[data-card-custom-fields]').getByText('No', { exact: true }).isVisible()).toBe(true)
    expect(await stored(page, key)).toEqual({})

    await remote.check()
    await expect.poll(() => stored(page, key)).toEqual({ Remote: true })
    await page.locator('[data-card-custom-fields]').getByText('Yes', { exact: true }).waitFor()
    await expect.poll(() => remote.isEnabled()).toBe(true)
    await remote.uncheck()
    await expect.poll(() => stored(page, key)).toEqual({ Remote: false })
    await reload(page)
    expect(await remote.isChecked()).toBe(false)
    expect(await stored(page, key)).toEqual({ Remote: false })
  })

  test('picks, changes and clears a single-select option across reload', { timeout: 60_000 }, async () => {
    const { page, key, visit } = await seed([{ name: 'Stage', type: 'single_select', options: ['Applied', 'Interview', 'Offer'] }])
    await visit()
    await page.getByRole('button', { name: 'Set Stage' }).click()
    await page.getByRole('menuitemradio', { name: 'Interview' }).click()
    await visible(page.getByRole('button', { name: 'Stage: Interview' }))
    await reload(page)
    await page.getByRole('button', { name: 'Stage: Interview' }).click()
    expect(await page.getByRole('menuitemradio', { name: 'Interview' }).getAttribute('aria-checked')).toBe('true')
    await page.getByRole('menuitemradio', { name: 'Offer' }).click()
    await visible(page.getByRole('button', { name: 'Stage: Offer' }))
    await reload(page)
    await page.getByRole('button', { name: 'Stage: Offer' }).click()
    await page.getByRole('menuitem', { name: 'Clear stage' }).click()
    await visible(page.getByRole('button', { name: 'Set Stage' }))
    await reload(page)
    await visible(page.getByRole('button', { name: 'Set Stage' }))
    expect(await stored(page, key)).toEqual({})
  })

  test('the side panel edits fields too', { timeout: 60_000 }, async () => {
    const { page, key, visit } = await seed([{ name: 'Location', type: 'text' }], { path: '/projects/{project}/backlog?card={key}' })
    await visit()
    const location = page.getByRole('textbox', { name: 'Location', exact: true })
    await page.getByRole('button', { name: 'Set Location' }).click()
    await location.fill('Utrecht')
    await location.press('Enter')
    await visible(page.getByRole('button', { name: 'Location: Utrecht' }))
    await page.getByRole('link', { name: 'Manage fields' }).waitFor()
    await expect.poll(() => stored(page, key)).toEqual({ Location: 'Utrecht' })
  })

  test('an archived project shows values as read-only text without a Manage fields link', { timeout: 60_000 }, async () => {
    const { page, visit, setValue } = await seed([
      { name: 'Location', type: 'text' },
      { name: 'Posting', type: 'url' },
      { name: 'Remote', type: 'checkbox' }
    ], { archiveProject: true })
    await setValue('Location', { textValue: 'Utrecht' })
    await setValue('Posting', { textValue: 'https://brightwater.example/jobs/4127' })
    await setValue('Remote', { booleanValue: true })
    await visit()
    const block = page.locator('[data-card-custom-fields]')
    await block.getByText('Utrecht', { exact: true }).waitFor()
    expect(await block.getByRole('button').count()).toBe(0)
    expect(await block.getByRole('link', { name: 'brightwater.example/jobs/4127' }).getAttribute('href')).toBe('https://brightwater.example/jobs/4127')
    expect(await page.getByRole('checkbox', { name: 'Remote' }).isDisabled()).toBe(true)
    expect(await page.getByRole('checkbox', { name: 'Remote' }).isChecked()).toBe(true)
    expect(await page.getByRole('link', { name: 'Manage fields' }).count()).toBe(0)
  })

  test('the timeline shows setting, changing and clearing a value from the UI and the API, and archival', { timeout: 90_000 }, async () => {
    const { page, projectId, key, visit } = await seed([{ name: 'Offer', type: 'currency', currency: 'EUR' }])
    await visit()
    const lines = () => page.locator('[data-activity-text]').allInnerTexts()
    const offer = page.getByRole('textbox', { name: 'Offer in EUR', exact: true })
    await page.getByRole('button', { name: 'Set Offer' }).click()
    await offer.fill('55000')
    await offer.press('Enter')
    // Without a reload: the timeline follows the edit.
    await expect.poll(lines).toContain('Project Owner set Offer to €55,000')

    const patch = (value: unknown) => page.context().request.fetch(new URL(`/api/v1/cards/${key}`, page.url()).href, {
      method: 'PATCH', data: { customFields: { [fieldId]: value } }
    })
    const [field] = await database.select({ id: customField.id }).from(customField).where(eq(customField.projectId, projectId))
    const fieldId = field!.id
    expect((await patch('62000')).status()).toBe(200)
    expect((await patch('62000.00')).status()).toBe(200)
    expect((await patch('1.234')).status()).toBe(422)
    await reload(page)
    await expect.poll(lines).toContain('Project Owner changed Offer from €55,000 to €62,000')

    await page.getByRole('button', { name: 'Offer: €62,000' }).click()
    await offer.fill('')
    await offer.press('Enter')
    await expect.poll(lines).toContain('Project Owner cleared Offer, was €62,000')
    // The unchanged and the failed API writes left nothing.
    expect((await lines()).filter(line => line.includes('Offer'))).toEqual([
      'Project Owner cleared Offer, was €62,000',
      'Project Owner changed Offer from €55,000 to €62,000',
      'Project Owner set Offer to €55,000'
    ])

    await database.update(customField).set({ archivedAt: new Date() }).where(eq(customField.id, fieldId))
    await reload(page)
    await expect.poll(lines).toContain('Project Owner cleared Offer (archived), was €62,000')
  })
})
