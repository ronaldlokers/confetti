import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { cardLabel, label } from '~~/server/database/schema/label'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// Card 1 carries "api" (orange) and the archived "bug" (pink); "ui" (teal) and "docs" (lime) are free.
async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const [issue] = await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Labelled card' }).returning({ id: card.id })
  const [api, , , bug] = await database.insert(label).values([
    { projectId, name: 'api', color: 'orange' },
    { projectId, name: 'ui', color: 'teal' },
    { projectId, name: 'docs', color: 'lime' },
    { projectId, name: 'bug', color: 'pink', archivedAt: new Date() }
  ]).returning({ id: label.id })
  await database.insert(cardLabel).values([
    { projectId, cardId: issue!.id, labelId: api!.id },
    { projectId, cardId: issue!.id, labelId: bug!.id }
  ])
  await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
  const labels = page.locator('[data-card-labels]')
  await labels.waitFor()
  return { page, labels, cardId: issue!.id }
}

const badges = (page: Page) => page.locator('[data-card-label]').evaluateAll(els => els.map(el => el.getAttribute('data-card-label')))
const stored = async (cardId: string) => (await database.select({ name: label.name }).from(cardLabel)
  .innerJoin(label, eq(cardLabel.labelId, label.id)).where(eq(cardLabel.cardId, cardId))).map(item => item.name).sort()
const status = (page: Page) => page.locator('[data-card-label-status]').textContent()

async function openMenu(page: Page) {
  const trigger = page.getByRole('button', { name: `Add label to ${prefix}-1` })
  await expect.poll(() => trigger.isEnabled()).toBe(true)
  await trigger.click()
  const search = page.getByPlaceholder('Search labels')
  await expect.poll(() => search.evaluate(el => el === document.activeElement)).toBe(true)
  return search
}

describe('card labels on the card page', { timeout: 60_000 }, async () => {
  await setupE2e()

  test('shows assigned labels as colored badges, the archived one marked, and offers only active labels', async () => {
    const { page, labels } = await seed()
    await expect.poll(() => badges(page)).toEqual(['api', 'bug'])
    const api = labels.locator('[data-card-label="api"]')
    const bug = labels.locator('[data-card-label="bug"]')
    expect(await api.getAttribute('data-archived')).toBeNull()
    expect(await bug.getAttribute('data-archived')).toBe('true')
    expect(await bug.textContent()).toContain('archived')
    expect(await api.textContent()).not.toContain('archived')
    expect(await bug.evaluate(el => getComputedStyle(el).borderStyle)).toBe('dashed')
    const dot = (badge: typeof api) => badge.locator('span[aria-hidden="true"]').first().evaluate(el => getComputedStyle(el).backgroundColor)
    expect(await dot(api)).toBe(await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = 'var(--swatch-orange)'
      document.body.append(probe)
      const colour = getComputedStyle(probe).backgroundColor
      probe.remove()
      return colour
    }))

    await openMenu(page)
    const options = page.getByRole('option')
    await expect.poll(() => options.allTextContents().then(texts => texts.map(text => text.trim()))).toEqual(['api', 'docs', 'ui'])
    expect(await page.getByRole('option', { name: 'api' }).getAttribute('aria-selected')).toBe('true')
    expect(await page.getByRole('option', { name: 'bug' }).count()).toBe(0)
  })

  test('adds a label by keyboard search without a reload, announces it, and keeps it after reloading', async () => {
    const { page, cardId } = await seed()
    const search = await openMenu(page)
    await search.fill('ui')
    await expect.poll(() => page.getByRole('option').allTextContents().then(texts => texts.map(text => text.trim()))).toEqual(['ui'])
    await search.press('Enter')
    await expect.poll(() => badges(page)).toEqual(['api', 'bug', 'ui'])
    await expect.poll(() => status(page)).toBe('Added label ui')
    await expect.poll(() => stored(cardId)).toEqual(['api', 'bug', 'ui'])

    await page.keyboard.press('Escape')
    await reloadPage(page)
    await expect.poll(() => badges(page)).toEqual(['api', 'bug', 'ui'])
  })

  test('removes an active label from the menu and an archived one from its badge', async () => {
    const { page, cardId } = await seed()
    await openMenu(page)
    await page.getByRole('option', { name: 'api' }).click()
    await expect.poll(() => badges(page)).toEqual(['bug'])
    await expect.poll(() => status(page)).toBe('Removed label api')
    await expect.poll(() => stored(cardId)).toEqual(['bug'])
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('listbox').count()).toBe(0)

    await page.getByRole('button', { name: 'Remove label bug' }).click()
    await expect.poll(() => badges(page)).toEqual([])
    await expect.poll(() => status(page)).toBe('Removed label bug')
    await expect.poll(() => stored(cardId)).toEqual([])
    // An archived label that is removed cannot be added back.
    await openMenu(page)
    await expect.poll(() => page.getByRole('option').count()).toBe(3)
    expect(await page.getByRole('option', { name: 'bug' }).count()).toBe(0)
  })

  test('shows a change at once and undoes it when the save fails', async () => {
    const { page, cardId } = await seed()
    // Each save is held until the test releases it with a 500.
    const held: (() => Promise<void>)[] = []
    await page.route('**/api/v1/cards/*/labels/*', route => void held.push(() => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })))
    const alert = page.locator('[data-card-labels] [role="alert"]')

    const search = await openMenu(page)
    await search.fill('ui')
    await search.press('Enter')
    await expect.poll(() => badges(page)).toEqual(['api', 'bug', 'ui'])
    await expect.poll(() => held.length).toBe(1)
    await held.shift()!()
    await expect.poll(() => badges(page)).toEqual(['api', 'bug'])
    await expect.poll(() => alert.textContent()).toBe('We couldn\'t change the labels. Try again.')
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('listbox').count()).toBe(0)

    await page.getByRole('button', { name: 'Remove label bug' }).click()
    await expect.poll(() => badges(page)).toEqual(['api'])
    await expect.poll(() => held.length).toBe(1)
    await held.shift()!()
    await expect.poll(() => badges(page)).toEqual(['api', 'bug'])
    // The undone archived label keeps its marking.
    expect(await page.locator('[data-card-label="bug"]').getAttribute('data-archived')).toBe('true')
    expect(await stored(cardId)).toEqual(['api', 'bug'])
  })

  test('creates a missing label with the next free colour and assigns it, by keyboard', async () => {
    const { page, cardId } = await seed()
    const search = await openMenu(page)
    await search.fill('doc')
    // Partial matches come first; the create row last, with the first colour no active label uses.
    await expect.poll(() => page.getByRole('option').allTextContents().then(texts => texts.map(text => text.trim())))
      .toEqual(['docs', 'Create label “doc”, colour Blue'])
    await search.press('ArrowDown')
    await search.press('Enter')
    await expect.poll(() => badges(page)).toEqual(['api', 'bug', 'doc'])
    await expect.poll(() => status(page)).toBe('Created label doc and added it')
    await expect.poll(() => stored(cardId)).toEqual(['api', 'bug', 'doc'])
    const [created] = await database.select({ color: label.color }).from(label).where(eq(label.name, 'doc'))
    expect(created!.color).toBe('blue')
    await expect.poll(() => page.getByRole('option', { name: 'doc', exact: true }).getAttribute('aria-selected')).toBe('true')
    expect(await page.getByRole('option', { name: /^Create label/ }).count()).toBe(0)
  })

  test('offers no create row for an existing, archived or too long name, and says why', async () => {
    const { page } = await seed()
    const search = await openMenu(page)
    const options = () => page.getByRole('option').allTextContents().then(texts => texts.map(text => text.trim()))
    const note = page.locator('[data-card-label-note]')

    await search.fill('API')
    await expect.poll(options).toEqual(['api'])
    expect(await note.count()).toBe(0)

    await search.fill('BUG')
    await expect.poll(() => note.textContent().then(text => text?.trim())).toBe('“bug” is archived. Restore it in Settings › Labels.')
    expect(await options()).toEqual([])
    expect(await note.getByRole('link', { name: 'Settings › Labels' }).getAttribute('href')).toMatch(/\/settings\?tab=labels$/)

    await search.fill('x'.repeat(51))
    await expect.poll(() => note.textContent().then(text => text?.trim())).toBe('Names can be at most 50 characters.')
    expect(await options()).toEqual([])
  })

  test('offers the label instead when its name was taken meanwhile', async () => {
    const { page, cardId } = await seed()
    const search = await openMenu(page)
    await search.fill('ops')
    await expect.poll(() => page.getByRole('option').allTextContents().then(texts => texts.map(text => text.trim())))
      .toEqual(['Create label “ops”, colour Blue'])
    const [{ projectId }] = await database.select({ projectId: card.projectId }).from(card).where(eq(card.id, cardId)) as [{ projectId: string }]
    await database.insert(label).values({ projectId, name: 'OPS', color: 'red' })
    await search.press('Enter')
    await expect.poll(() => page.locator('[data-card-labels] [role="alert"]').textContent())
      .toBe('A label named “ops” already exists. Pick another name.')
    await expect.poll(() => page.getByRole('option').allTextContents().then(texts => texts.map(text => text.trim()))).toEqual(['OPS'])
    expect(await stored(cardId)).toEqual(['api', 'bug'])
  })
})
