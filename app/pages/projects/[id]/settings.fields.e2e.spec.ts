import { setupE2e } from '~~/test/e2e'
import { and, asc, eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { customField, customFieldOption } from '~~/server/database/schema/custom-field'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// Stage (single select: Applied, Interview), Offer (EUR), Remote (checkbox), and Referral, archived.
async function seed({ withFields = true, width = 1280 } = {}) {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  if (withFields) {
    const [stage] = await database.insert(customField).values([
      { projectId, name: 'Stage', type: 'single_select', position: 1 },
      { projectId, name: 'Offer', type: 'currency', currency: 'EUR', position: 2 },
      { projectId, name: 'Remote', type: 'checkbox', position: 3 },
      { projectId, name: 'Referral', type: 'text', position: 4, archivedAt: new Date() }
    ]).returning({ id: customField.id })
    await database.insert(customFieldOption).values([
      { fieldId: stage!.id, name: 'Applied', position: 1 },
      { fieldId: stage!.id, name: 'Interview', position: 2 }
    ])
  }
  await page.setViewportSize({ width, height: 900 })
  await page.goto(new URL(`/projects/${projectId}/settings?tab=fields`, page.url()).href, { waitUntil: 'hydration' })
  return { page, projectId }
}

const stored = async (projectId: string) =>
  (await database.select().from(customField).where(eq(customField.projectId, projectId)).orderBy(asc(customField.position)))
    .map(item => [item.name, item.type, item.currency, item.archivedAt ? 'archived' : undefined].filter(Boolean).join(':'))
const storedOptions = async (projectId: string, name: string) => {
  const [field] = await database.select({ id: customField.id }).from(customField)
    .where(and(eq(customField.projectId, projectId), eq(customField.name, name)))
  return (await database.select({ name: customFieldOption.name }).from(customFieldOption)
    .where(eq(customFieldOption.fieldId, field!.id)).orderBy(asc(customFieldOption.position))).map(option => option.name)
}
const names = (page: Page) =>
  page.locator('[data-fields] [data-field-name-text]').allTextContents().then(texts => texts.map(text => text.trim()))
const dialog = (page: Page) => page.locator('[data-field-dialog]')
const optionNames = (page: Page) =>
  dialog(page).locator('[data-field-option-name]').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))

describe('managing custom fields in project settings', { timeout: 120_000 }, async () => {
  await setupE2e()

  test('a project without fields shows the empty state; fields of every kind are created and survive a reload', async () => {
    const { page, projectId } = await seed({ withFields: false })
    expect(await page.getByRole('heading', { name: 'Custom fields', level: 1 }).isVisible()).toBe(true)
    expect(await page.getByText('Only the project owner can change custom fields.').isVisible()).toBe(true)
    expect(await page.getByRole('heading', { name: 'No custom fields yet' }).isVisible()).toBe(true)

    // A blank name is refused; Text is preselected.
    await page.locator('[data-field-new]').click()
    await expect.poll(() => dialog(page).isVisible()).toBe(true)
    expect(await dialog(page).getByRole('radio', { name: /^Text/ }).isChecked()).toBe(true)
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => page.locator('[data-field-name-error]').textContent()).toBe('Give the field a name.')
    expect(await page.locator('[data-field-name]').getAttribute('aria-invalid')).toBe('true')

    await page.locator('[data-field-name]').fill('Location')
    await page.locator('[data-field-name]').press('Enter')
    await expect.poll(() => names(page)).toEqual(['Location'])
    expect(await page.locator('[data-fields-empty]').count()).toBe(0)

    // A currency field keeps the currency picked from the searchable list.
    await page.locator('[data-field-new]').click()
    await page.locator('[data-field-name]').fill('Offer')
    await dialog(page).locator('[data-field-type="currency"]').click()
    expect(await page.locator('[data-field-currency]').textContent()).toContain('EUR, Euro (€)')
    await page.locator('[data-field-currency]').click()
    await page.getByPlaceholder('Search currencies').fill('USD')
    await page.getByRole('option', { name: /^USD, US Dollar/ }).click()
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => names(page)).toEqual(['Location', 'Offer'])

    // A single select needs an option; options are added with Enter, reordered by keyboard and removed.
    await page.locator('[data-field-new]').click()
    await page.locator('[data-field-name]').fill('Stage')
    await dialog(page).locator('[data-field-type="single_select"]').click()
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => page.locator('[data-field-options-error]').textContent()).toBe('Add at least one option.')
    const add = page.locator('[data-field-new-option]')
    for (const option of ['Applied', 'Interview', 'Rejected', 'Offer']) {
      await add.fill(option)
      await add.press('Enter')
    }
    await add.fill('applied')
    await add.press('Enter')
    await expect.poll(() => page.locator('[data-field-options-error]').textContent()).toBe('There\'s already an option called Applied.')
    await add.fill('')
    expect(await optionNames(page)).toEqual(['Applied', 'Interview', 'Rejected', 'Offer'])
    const offerGrip = page.getByRole('button', { name: 'Reorder Offer' })
    await offerGrip.focus()
    // Escape during a lift puts the option back and keeps the dialog open.
    await offerGrip.press('Space')
    await offerGrip.press('ArrowUp')
    await page.getByRole('button', { name: 'Reorder Offer' }).press('Escape')
    await expect.poll(() => optionNames(page)).toEqual(['Applied', 'Interview', 'Rejected', 'Offer'])
    expect(await page.getByRole('dialog').getAttribute('data-state')).toBe('open')
    await offerGrip.press('Space')
    await offerGrip.press('ArrowUp')
    await page.getByRole('button', { name: 'Reorder Offer' }).press('Space')
    await page.getByRole('button', { name: 'Remove Rejected' }).click()
    await expect.poll(() => optionNames(page)).toEqual(['Applied', 'Interview', 'Offer'])
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => names(page)).toEqual(['Location', 'Offer', 'Stage'])
    expect(await page.locator('[data-field-row]').filter({ hasText: 'Stage' }).locator('[data-field-type-text]').textContent()).toContain('3 options')

    // A name taken by another field, ignoring case, is refused with that field's name.
    await page.locator('[data-field-new]').click()
    await page.locator('[data-field-name]').fill('stage')
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => page.locator('[data-field-name-error]').textContent())
      .toBe('There\'s already a field called Stage. Names are compared without case.')
    await page.keyboard.press('Escape')
    await expect.poll(() => dialog(page).count()).toBe(0)

    expect(await stored(projectId)).toEqual(['Location:text', 'Offer:currency:USD', 'Stage:single_select'])
    expect(await storedOptions(projectId, 'Stage')).toEqual(['Applied', 'Interview', 'Offer'])
    await reloadPage(page)
    expect(await names(page)).toEqual(['Location', 'Offer', 'Stage'])
    expect(await page.locator('[data-field-row]').filter({ hasText: 'Offer' }).locator('[data-field-type-text]').textContent()).toContain('USD')
  })

  test('a range field is created with the data type picked for it', async () => {
    const { page, projectId } = await seed({ withFields: false })
    await page.locator('[data-field-new]').click()
    await page.locator('[data-field-name]').fill('Salary')
    await dialog(page).locator('[data-field-type="range"]').click()
    await dialog(page).locator('[data-field-range-of="currency"]').click()
    expect(await page.locator('[data-field-currency]').textContent()).toContain('EUR, Euro (€)')
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => names(page)).toEqual(['Salary'])
    await reloadPage(page)
    expect(await page.locator('[data-field-type-text]').textContent()).toContain('Currency, EUR')
    const [created] = await database.select().from(customField).where(eq(customField.projectId, projectId))
    expect([created!.type, created!.rangeOf, created!.currency]).toEqual(['range', 'currency', 'EUR'])
  })

  test('editing renames, changes the currency and replaces the options, with the type fixed', async () => {
    const { page, projectId } = await seed()
    await page.getByRole('button', { name: 'Edit Offer' }).click()
    expect(await page.getByRole('heading', { name: 'Edit Offer' }).isVisible()).toBe(true)
    expect(await page.locator('[data-field-type-fixed]').textContent()).toContain('Currency')
    expect(await dialog(page).getByRole('radio').count()).toBe(0)
    await page.locator('[data-field-name]').fill('Salary')
    await page.locator('[data-field-currency]').click()
    await page.getByPlaceholder('Search currencies').fill('GBP')
    await page.getByRole('option', { name: /^GBP/ }).click()
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => stored(projectId)).toEqual(['Stage:single_select', 'Salary:currency:GBP', 'Remote:checkbox', 'Referral:text:archived'])

    const optionId = async (name: string) => (await database.select({ id: customFieldOption.id }).from(customFieldOption)
      .innerJoin(customField, eq(customField.id, customFieldOption.fieldId))
      .where(and(eq(customField.projectId, projectId), eq(customFieldOption.name, name))))[0]?.id
    const before = await optionId('Interview')
    await page.getByRole('button', { name: 'Edit Stage' }).click()
    expect(await page.getByText('Removing an option clears it on the issues that use it.').isVisible()).toBe(true)
    await page.getByRole('button', { name: 'Remove Applied' }).click()
    await dialog(page).getByLabel('Option 1 of 1').fill('Interviewing')
    await page.locator('[data-field-new-option]').fill('Offer')
    await page.locator('[data-field-new-option]').press('Enter')
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => storedOptions(projectId, 'Stage')).toEqual(['Interviewing', 'Offer'])
    // The renamed option keeps its id, so issues keep the choice.
    expect(before).toBeDefined()
    expect(await optionId('Interviewing')).toBe(before)

    // Saving without a change sends nothing and closes.
    await page.getByRole('button', { name: 'Edit Remote' }).click()
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => dialog(page).count()).toBe(0)
  })

  test('reorders fields by keyboard, Escape cancels a move, and the order survives a reload', async () => {
    const { page, projectId } = await seed()
    expect(await names(page)).toEqual(['Stage', 'Offer', 'Remote'])

    const grip = (name: string) => page.getByRole('button', { name: `Reorder ${name}` })
    await grip('Stage').focus()
    await grip('Stage').press('Space')
    await grip('Stage').press('ArrowDown')
    await grip('Stage').press('Escape')
    await expect.poll(() => names(page)).toEqual(['Stage', 'Offer', 'Remote'])
    await waitForIdle(page)
    expect(await stored(projectId)).toEqual(['Stage:single_select', 'Offer:currency:EUR', 'Remote:checkbox', 'Referral:text:archived'])

    await grip('Remote').focus()
    await grip('Remote').press('Space')
    await grip('Remote').press('ArrowUp')
    await grip('Remote').press('ArrowUp')
    await expect.poll(() => page.locator('[data-field-announce]').textContent()).toContain('Remote moved to position 1 of 3.')
    await grip('Remote').press('Space')
    await expect.poll(() => stored(projectId)).toEqual(['Remote:checkbox', 'Stage:single_select', 'Offer:currency:EUR', 'Referral:text:archived'])
    await reloadPage(page)
    expect(await names(page)).toEqual(['Remote', 'Stage', 'Offer'])
  })

  test('archiving asks nothing and Undo restores; archived fields are listed apart and restored from there', async () => {
    const { page, projectId } = await seed()
    await page.getByRole('button', { name: 'Archive Offer' }).click()
    await expect.poll(() => names(page)).toEqual(['Stage', 'Remote'])
    expect(await stored(projectId)).toContain('Offer:currency:EUR:archived')
    await page.getByRole('button', { name: 'Undo' }).click()
    // A restored field goes last.
    await expect.poll(() => stored(projectId)).toEqual(['Stage:single_select', 'Remote:checkbox', 'Referral:text:archived', 'Offer:currency:EUR'])
    await expect.poll(() => names(page)).toEqual(['Stage', 'Remote', 'Offer'])

    const toggle = page.locator('[data-fields-archived-toggle]')
    expect(await toggle.getAttribute('aria-expanded')).toBe('false')
    expect(await toggle.textContent()).toContain('1')
    expect(await page.getByRole('button', { name: 'Restore Referral' }).isVisible()).toBe(false)
    await toggle.click()
    expect(await page.getByText('Archived fields keep their values but are hidden on issues and board cards.').isVisible()).toBe(true)
    await page.getByRole('button', { name: 'Restore Referral' }).click()
    await expect.poll(() => names(page)).toEqual(['Stage', 'Remote', 'Offer', 'Referral'])
    expect(await page.locator('[data-fields-archived]').count()).toBe(0)
    await reloadPage(page)
    expect(await names(page)).toEqual(['Stage', 'Remote', 'Offer', 'Referral'])
  })

  test('turns fields on for board cards up to four, and archiving turns one off', async () => {
    const { page, projectId } = await seed()
    await database.insert(customField).values([
      { projectId, name: 'Follow-up', type: 'date', position: 5 },
      { projectId, name: 'Website', type: 'url', position: 6 }
    ])
    await reloadPage(page)
    const toggle = (name: string) => page.getByRole('switch', { name: `Show ${name} on board cards` })
    const hint = page.locator('[data-fields-on-cards]')
    const shown = async () => (await database.select({ name: customField.name }).from(customField)
      .where(and(eq(customField.projectId, projectId), eq(customField.showOnCard, true))).orderBy(asc(customField.position))).map(item => item.name)
    expect(await hint.textContent()).toContain('No fields show on board cards. Turn on On cards for up to 4 fields.')

    for (const [index, name] of ['Stage', 'Offer', 'Remote'].entries()) {
      await expect.poll(() => toggle(name).isEnabled()).toBe(true)
      await toggle(name).click()
      await expect.poll(() => hint.textContent()).toContain(`${index + 1} of 4 fields show on board cards. Empty values are left out.`)
    }
    await expect.poll(() => toggle('Follow-up').isEnabled()).toBe(true)
    await toggle('Follow-up').click()
    await expect.poll(() => hint.textContent()).toContain('4 of 4 fields show on board cards. Turn one off to choose another.')
    expect(await toggle('Website').isDisabled()).toBe(true)
    expect(await toggle('Stage').getAttribute('aria-checked')).toBe('true')
    expect(await shown()).toEqual(['Stage', 'Offer', 'Remote', 'Follow-up'])

    // Archiving Offer takes it off cards, so Website can go on; restored, Offer stays off.
    await page.getByRole('button', { name: 'Archive Offer' }).click()
    await expect.poll(() => toggle('Website').isEnabled()).toBe(true)
    await toggle('Website').click()
    await expect.poll(() => shown()).toEqual(['Stage', 'Remote', 'Follow-up', 'Website'])
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => names(page)).toEqual(['Stage', 'Remote', 'Follow-up', 'Website', 'Offer'])
    expect(await toggle('Offer').getAttribute('aria-checked')).toBe('false')
    expect(await toggle('Offer').isDisabled()).toBe(true)

    await toggle('Stage').click()
    await expect.poll(() => shown()).toEqual(['Remote', 'Follow-up', 'Website'])
    await reloadPage(page)
    expect(await hint.textContent()).toContain('3 of 4 fields show on board cards.')
    expect(await toggle('Stage').getAttribute('aria-checked')).toBe('false')
  })

  test('on a phone, More actions moves a field and opens the editor as a sheet', async () => {
    const { page, projectId } = await seed({ width: 390 })
    expect(await page.getByRole('button', { name: 'Edit Stage' }).isVisible()).toBe(false)
    await page.getByRole('button', { name: 'More actions for Stage' }).click()
    const sheet = page.locator('[data-field-actions]')
    await expect.poll(() => sheet.isVisible()).toBe(true)
    expect(await page.getByText('Single-select · position 1 of 3').isVisible()).toBe(true)
    expect(await sheet.getByRole('button', { name: 'Move up' }).isDisabled()).toBe(true)
    await sheet.getByRole('button', { name: 'Move down' }).click()
    await expect.poll(() => stored(projectId)).toEqual(['Offer:currency:EUR', 'Stage:single_select', 'Remote:checkbox', 'Referral:text:archived'])
    await expect.poll(() => names(page)).toEqual(['Offer', 'Stage', 'Remote'])

    await page.getByRole('button', { name: 'More actions for Remote' }).click()
    await sheet.getByRole('button', { name: 'Edit' }).click()
    await expect.poll(() => dialog(page).isVisible()).toBe(true)
    await page.locator('[data-field-name]').fill('Remote only')
    await page.locator('[data-field-submit]').click()
    await expect.poll(() => names(page)).toEqual(['Offer', 'Stage', 'Remote only'])
  })
})
