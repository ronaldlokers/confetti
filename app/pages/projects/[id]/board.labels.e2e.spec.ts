import { describe, expect, test } from 'vitest'
import type { E2ePage as Page } from '~~/test/helpers/page'

import { card } from '~~/server/database/schema/card'
import { cardLabel, label } from '~~/server/database/schema/label'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

const LONG = 'needs design review before the release goes out'

// CF-1 (epic CF-4) carries five labels, the archived "bug" among them; CF-2 has none; CF-3 has "bug" and the long one.
async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const [epic] = await database.insert(card).values({ projectId, number: 4, rank: 4, title: 'Labels epic', type: 'epic' }).returning({ id: card.id })
  const cards = await database.insert(card).values([1, 2, 3].map(number => ({
    projectId, number, rank: number, title: `Card ${number}`, backlogSection: 'ready', epicId: number === 1 ? epic!.id : null
  }))).returning({ id: card.id, number: card.number })
  const cardId = (number: number) => cards.find(row => row.number === number)!.id
  const [api, ui, bug, long, docs] = await database.insert(label).values([
    { projectId, name: 'api', color: 'orange' },
    { projectId, name: 'ui', color: 'teal' },
    { projectId, name: 'bug', color: 'pink', archivedAt: new Date() },
    { projectId, name: LONG, color: 'red' },
    { projectId, name: 'docs', color: 'lime' }
  ]).returning({ id: label.id })
  await database.insert(cardLabel).values([
    ...[api, ui, bug, long, docs].map(item => ({ projectId, cardId: cardId(1), labelId: item!.id })),
    { projectId, cardId: cardId(3), labelId: bug!.id },
    { projectId, cardId: cardId(3), labelId: long!.id }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href, { waitUntil: 'hydration' })
  await page.locator(`[data-board-card="${prefix}-1"] [data-board-card-labels]`).waitFor()
  return { page }
}

const boardCard = (page: Page, number: number) => page.locator(`[data-board-card="${prefix}-${number}"]`)
const chips = (page: Page, number: number) => boardCard(page, number).locator('[data-board-label]')
  .evaluateAll(els => els.map(el => el.getAttribute('data-board-label')))

// Contrast ratio of an element's text on the first opaque background behind it (WCAG relative luminance).
const contrast = (page: Page, selector: string) => page.locator(selector).evaluate((el) => {
  const rgb = (colour: string) => colour.match(/[\d.]+/g)!.map(Number)
  const luminance = (colour: string) => {
    const [r, g, b] = rgb(colour).slice(0, 3).map((value) => {
      const channel = value / 255
      return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  let node: Element | null = el
  let background = 'rgba(0, 0, 0, 0)'
  while (node && (rgb(background)[3] ?? 1) === 0) {
    background = getComputedStyle(node).backgroundColor
    node = node.parentElement
  }
  const [light, dark] = [luminance(getComputedStyle(el).color), luminance(background)].sort((a, b) => b - a)
  return (light! + 0.05) / (dark! + 0.05)
})

describe('labels on board cards', { timeout: 60_000 }, async () => {
  await setupE2e()

  test('shows up to three chips by name between title and epic, folds the rest into +N, and none on a card without labels', async () => {
    const { page } = await seed()

    expect(await chips(page, 1)).toEqual(['api', 'bug', 'docs'])
    const more = boardCard(page, 1).locator('[data-board-label-more]')
    expect(await more.locator('[aria-hidden="true"]').textContent()).toBe('+2')
    expect(await more.getAttribute('title')).toBe(`2 more labels: ${LONG}, ui`)
    expect(await more.textContent()).toContain(`2 more labels: ${LONG}, ui`)

    // Title, then labels, then epic.
    const markers = ['data-card-key', 'data-board-card-title', 'data-board-card-labels', 'data-card-epic']
    const order = await boardCard(page, 1).evaluate((el, attrs) => {
      const selector = attrs.map(attr => `[${attr}]`).join(',')
      return [...el.querySelectorAll(selector)].map(child => attrs.find(attr => child.hasAttribute(attr)))
    }, markers)
    expect(order).toEqual(markers)
    expect(await boardCard(page, 1).locator('[data-board-card-labels]').textContent()).toContain('Labels:')

    expect(await boardCard(page, 2).locator('[data-board-card-labels]').count()).toBe(0)
  })

  test('marks an archived label with a dashed outline, a hollow square and "(archived)"', async () => {
    const { page } = await seed()
    expect(await chips(page, 3)).toEqual(['bug', LONG])
    const bug = boardCard(page, 3).locator('[data-board-label="bug"]')
    const api = boardCard(page, 1).locator('[data-board-label="api"]')
    expect(await bug.getAttribute('data-archived')).toBe('true')
    expect(await api.getAttribute('data-archived')).toBeNull()
    expect(await bug.evaluate(el => getComputedStyle(el).borderStyle)).toBe('dashed')
    expect(await api.evaluate(el => getComputedStyle(el).borderStyle)).toBe('solid')
    expect(await bug.textContent()).toContain('(archived)')
    expect(await api.textContent()).not.toContain('archived')
    expect(await bug.getAttribute('title')).toBe('bug (archived)')

    const square = (chip: typeof bug) => chip.locator('span[aria-hidden="true"]').first().evaluate((el) => {
      const style = getComputedStyle(el)
      return { fill: style.backgroundColor, edge: style.borderTopColor, edgeWidth: style.borderTopWidth }
    })
    const swatch = (name: string) => page.evaluate((name) => {
      const probe = document.createElement('span')
      probe.style.color = `var(--swatch-${name})`
      document.body.append(probe)
      const colour = getComputedStyle(probe).color
      probe.remove()
      return colour
    }, name)
    expect(await square(bug)).toMatchObject({ fill: 'rgba(0, 0, 0, 0)', edge: await swatch('pink') })
    expect((await square(bug)).edgeWidth).not.toBe('0px')
    expect((await square(api)).fill).toBe(await swatch('orange'))
  })

  test('truncates a long label name with an ellipsis and shows it in full on hover', async () => {
    const { page } = await seed()
    const chip = boardCard(page, 3).locator(`[data-board-label="${LONG}"]`)
    const name = chip.locator('span.truncate')
    expect(await name.evaluate(el => getComputedStyle(el).textOverflow)).toBe('ellipsis')
    expect(await name.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
    expect(await chip.getAttribute('title')).toBe(LONG)
  })

  test('chip text has at least 4.5:1 contrast in light and dark mode', async () => {
    const { page } = await seed()
    for (const mode of ['light', 'dark']) {
      await page.evaluate((mode) => {
        document.documentElement.classList.toggle('dark', mode === 'dark')
        document.documentElement.classList.toggle('light', mode === 'light')
      }, mode)
      for (const selector of [
        `[data-board-card="${prefix}-1"] [data-board-label="api"]`,
        `[data-board-card="${prefix}-3"] [data-board-label="bug"]`,
        `[data-board-card="${prefix}-1"] [data-board-label-more]`
      ]) {
        // Polled: the card background fades to the new mode.
        await expect.poll(() => contrast(page, selector), { message: `${selector} in ${mode} mode` }).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test('a label added in the card panel shows on the board card at once', async () => {
    const { page } = await seed()
    await boardCard(page, 2).click()
    const trigger = page.getByRole('button', { name: `Add label to ${prefix}-2` })
    await expect.poll(() => trigger.isEnabled()).toBe(true)
    await trigger.click()
    const search = page.getByPlaceholder('Search labels')
    await expect.poll(() => search.evaluate(el => el === document.activeElement)).toBe(true)
    await search.fill('ui')
    await expect.poll(() => page.getByRole('option').allTextContents().then(texts => texts.map(text => text.trim()))).toEqual(['ui'])
    await search.press('Enter')
    await expect.poll(() => chips(page, 2)).toEqual(['ui'])
  })
})
