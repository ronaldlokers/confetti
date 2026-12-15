import { setupE2e } from '~~/test/e2e'
import { asc, eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { cardLabel, label } from '~~/server/database/schema/label'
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

// "api" (orange) is on two cards, "ui" (teal) on none, "bug" (pink) is archived and on one card.
async function seed(withLabels = true) {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  if (withLabels) {
    const cards = await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'One', backlogSection: 'inbox' },
      { projectId, number: 2, rank: 2, title: 'Two', backlogSection: 'inbox' }
    ]).returning({ id: card.id })
    const [api, , bug] = await database.insert(label).values([
      { projectId, name: 'api', color: 'orange' },
      { projectId, name: 'ui', color: 'teal' },
      { projectId, name: 'bug', color: 'pink', archivedAt: new Date() }
    ]).returning({ id: label.id })
    await database.insert(cardLabel).values([
      { projectId, cardId: cards[0]!.id, labelId: api!.id },
      { projectId, cardId: cards[1]!.id, labelId: api!.id },
      { projectId, cardId: cards[0]!.id, labelId: bug!.id }
    ])
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(`/projects/${projectId}/settings?tab=labels`, page.url()).href, { waitUntil: 'hydration' })
  return { page, projectId }
}

const names = (page: Page, list: 'active' | 'archived') =>
  page.locator(`[data-labels-${list}] [data-label-name-text]`).allTextContents().then(texts => texts.map(text => text.trim()))
const stored = async (projectId: string) =>
  (await database.select({ name: label.name, color: label.color, archived: label.archivedAt }).from(label)
    .where(eq(label.projectId, projectId)).orderBy(asc(label.name)))
    .map(item => `${item.name}:${item.color}${item.archived ? ':archived' : ''}`)
const row = (page: Page, name: string) => page.locator('[data-label-row]').filter({ has: page.getByText(name, { exact: true }) })
const toast = (page: Page, text: string) => page.getByText(text, { exact: true })

describe('managing labels in project settings', { timeout: 120_000 }, async () => {
  await setupE2e()

  test('a project without labels shows the empty state, and a label created by keyboard replaces it with Slate preselected', async () => {
    const { page, projectId } = await seed(false)
    expect(await page.getByRole('heading', { name: 'Labels', level: 1 }).isVisible()).toBe(true)
    expect(await page.locator('[data-labels-empty]').isVisible()).toBe(true)
    expect(await page.getByRole('radio', { name: 'Slate' }).isChecked()).toBe(true)

    // Blank and duplicate names are refused at the name field.
    await page.locator('[data-label-create-submit]').click()
    await expect.poll(() => page.locator('[data-label-new-name-error]').textContent()).toBe('Enter a name.')
    expect(await page.locator('[data-label-new-name]').getAttribute('aria-invalid')).toBe('true')

    await page.locator('[data-label-new-name]').fill('design')
    await page.locator('[data-label-new-name]').press('Enter')
    await expect.poll(() => names(page, 'active')).toEqual(['design'])
    expect(await page.locator('[data-labels-empty]').count()).toBe(0)
    expect(await row(page, 'design').getByText('0 cards').isVisible()).toBe(true)
    expect(await stored(projectId)).toEqual(['design:slate'])
    // The form is reset for the next label.
    expect(await page.locator('[data-label-new-name]').inputValue()).toBe('')

    await page.locator('[data-label-new-name]').fill(' Design ')
    await page.locator('[data-label-swatch-option="purple"]').click()
    await page.locator('[data-label-create-submit]').click()
    await expect.poll(() => page.locator('[data-label-new-name-error]').textContent())
      .toBe('A label named “Design” already exists. Pick another name.')
    expect(await page.locator('[data-label-new-name]').getAttribute('aria-invalid')).toBe('true')
    expect(await stored(projectId)).toEqual(['design:slate'])
  })

  test('lists active labels with colours and card counts, and archived ones apart', async () => {
    const { page } = await seed()
    expect(await names(page, 'active')).toEqual(['api', 'ui'])
    expect(await names(page, 'archived')).toEqual(['bug'])
    expect(await row(page, 'api').getByText('2 cards').isVisible()).toBe(true)
    expect(await row(page, 'ui').getByText('0 cards').isVisible()).toBe(true)
    expect(await row(page, 'bug').getByText('Stays on 1 card; not offered for new ones').isVisible()).toBe(true)
    const colour = await row(page, 'api').locator('[data-label-swatch]').evaluate(el => getComputedStyle(el).backgroundColor)
    const orange = await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = 'var(--swatch-orange)'
      document.body.append(probe)
      const value = getComputedStyle(probe).backgroundColor
      probe.remove()
      return value
    })
    expect(colour).toBe(orange)
  })

  test('renames in place: a duplicate name shows at the field, Escape cancels, Enter and leaving the field save', async () => {
    const { page, projectId } = await seed()
    await page.getByRole('button', { name: 'Rename ui' }).click()
    const input = page.locator('[data-label-name]')
    await expect.poll(() => input.evaluate(el => el === document.activeElement)).toBe(true)

    await input.fill('API')
    await input.press('Enter')
    await expect.poll(() => page.locator('[data-label-name-error]').textContent()).toBe('A label named “API” already exists. Pick another name.')
    expect(await input.getAttribute('aria-invalid')).toBe('true')
    expect(await page.locator('[data-label-name-error]').getAttribute('id')).toBe(await input.getAttribute('aria-describedby'))

    await input.press('Escape')
    await expect.poll(() => page.locator('[data-label-name]').count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Rename ui' }).evaluate(el => el === document.activeElement)).toBe(true)
    expect(await stored(projectId)).toEqual(['api:orange', 'bug:pink:archived', 'ui:teal'])

    await page.getByRole('button', { name: 'Rename ui' }).press('Enter')
    await page.locator('[data-label-name]').fill('frontend')
    await page.locator('[data-label-name]').press('Enter')
    await expect.poll(() => names(page, 'active')).toEqual(['api', 'frontend'])

    // Clicking elsewhere saves too.
    await page.getByRole('button', { name: 'Rename api' }).click()
    await page.locator('[data-label-name]').fill('backend')
    await page.getByRole('heading', { name: 'Labels', level: 1 }).click()
    await expect.poll(() => names(page, 'active')).toEqual(['backend', 'frontend'])
    expect(await stored(projectId)).toEqual(['backend:orange', 'bug:pink:archived', 'frontend:teal'])
  })

  test('recolours from the palette popover: picking saves, Escape changes nothing', async () => {
    const { page, projectId } = await seed()
    const trigger = page.getByRole('button', { name: 'Change color of api' })
    const palette = page.locator('[data-label-palette]')
    await trigger.click()
    expect(await palette.getByRole('button', { name: 'Orange' }).getAttribute('aria-pressed')).toBe('true')
    await page.keyboard.press('Escape')
    await expect.poll(() => palette.count()).toBe(0)
    expect(await stored(projectId)).toContain('api:orange')

    await trigger.click()
    await palette.getByRole('button', { name: 'Green' }).click()
    await expect.poll(() => stored(projectId)).toContain('api:green')
    await expect.poll(() => palette.count()).toBe(0)
  })

  test('archives without a dialog, Undo restores, and Restore brings an archived label back', async () => {
    const { page, projectId } = await seed()
    await page.getByRole('button', { name: 'Archive api' }).click()
    await expect.poll(() => names(page, 'archived')).toEqual(['api', 'bug'])
    expect(await names(page, 'active')).toEqual(['ui'])
    expect(await toast(page, 'Archived the label api').isVisible()).toBe(true)
    expect(await toast(page, 'It stays on 2 cards.').isVisible()).toBe(true)
    expect(await stored(projectId)).toEqual(['api:orange:archived', 'bug:pink:archived', 'ui:teal'])

    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => names(page, 'active')).toEqual(['api', 'ui'])
    expect(await names(page, 'archived')).toEqual(['bug'])
    expect(await stored(projectId)).toEqual(['api:orange', 'bug:pink:archived', 'ui:teal'])

    await page.getByRole('button', { name: 'Restore bug' }).click()
    await expect.poll(() => names(page, 'active')).toEqual(['api', 'bug', 'ui'])
    expect(await names(page, 'archived')).toEqual([])
    await waitForIdle(page)
    const types = (await database.select({ type: domainEvent.type }).from(domainEvent).where(eq(domainEvent.projectId, projectId))).map(item => item.type)
    expect(types.sort()).toEqual(['label.archived', 'label.restored', 'label.restored'])

    await reloadPage(page)
    expect(await names(page, 'active')).toEqual(['api', 'bug', 'ui'])
  })
})
