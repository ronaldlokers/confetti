import { themeColor, setupE2e } from '~~/test/e2e'
import type { Locator } from 'playwright-core'
import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { resolveMainTypeId } from '#server/services/cards/card-type'
import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { box, seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let projectId: string | undefined
let userId: string | undefined
let email: string | undefined

const track = (rows: CreatedRows) => {
  projectId = rows.projectId
  userId = rows.userId
  email = rows.email
}

registerCleanup(() => {
  const rows = { projectId, userId, email }
  projectId = undefined
  userId = undefined
  email = undefined
  return rows
})

describe('card details epic', async () => {
  await setupE2e()

  const seed = () => seedCardPage(track, { prefix })

  async function seedEpic() {
    const { page, projectId: id } = await seed()
    const [epic, other] = await database.insert(card).values([
      { projectId: id, number: 1, rank: 1, title: 'Board workflow', type: 'epic' },
      { projectId: id, number: 2, rank: 2, title: 'Other epic', type: 'epic' }
    ]).returning({ id: card.id })
    await database.insert(card).values([
      { projectId: id, number: 3, rank: 3, title: 'Query the board', statusId: await statusIdOf(database, id, 'done'), epicId: epic!.id },
      { projectId: id, number: 4, rank: 4, title: 'Render the columns', epicId: epic!.id },
      { projectId: id, number: 5, rank: 5, title: 'Loose issue' },
      { projectId: id, number: 6, rank: 6, title: 'Needle in another epic', epicId: other!.id }
    ])
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const issues = page.locator('[data-card-epic-issues]')
    await issues.waitFor()
    return { page, id, issues, menu: page.locator('[data-epic-issue-menu]'), epicId: epic!.id, otherId: other!.id }
  }

  // Scope by project: the test database keeps every earlier run's projects, each with its own card 5.
  const epicOf = async (projectId: string, key: number) => (await database.select({ epicId: card.epicId, backlogSection: card.backlogSection })
    .from(card).where(and(eq(card.projectId, projectId), eq(card.number, key))).then(rows => rows.find(Boolean)))!

  test('lists the issues of an epic like the tasks list', { timeout: 60_000 }, async () => {
    const { page, issues } = await seedEpic()
    await expect.poll(() => issues.getByRole('heading', { name: 'Issues', level: 2 }).isVisible()).toBe(true)
    expect(await issues.getByRole('heading', { name: 'Issues' }).evaluate(el => getComputedStyle(el).textTransform)).toBe('uppercase')
    await expect.poll(() => issues.getByText('1 of 2', { exact: true }).isVisible()).toBe(true)
    await expect.poll(() => issues.getByRole('img', { name: '1 of 2 issues done' }).isVisible()).toBe(true)
    const rows = issues.locator('ol > li')
    expect(await rows.count()).toBe(2)
    expect((await box(rows.first())).height).toBe(38)
    expect(await issues.locator('ol').evaluate(el => getComputedStyle(el.parentElement!).borderTopLeftRadius)).toBe('12px')

    const done = issues.getByRole('link', { name: `${prefix}-3 Query the board, Done` })
    const open = issues.getByRole('link', { name: `${prefix}-4 Render the columns, To do` })
    // Link name is the key, the title and the status as hidden text.
    expect(await done.count()).toBe(1)
    expect(await open.count()).toBe(1)
    expect(await done.getAttribute('href')).toBe(`/cards/${prefix}-3`)
    expect(await done.locator('svg[data-status-icon="done"]').getAttribute('aria-hidden')).toBe('true')
    const colour = (locator: Locator) => locator.evaluate(el => getComputedStyle(el).color)
    const primary = await colour(open.locator('[data-key-prefix]'))
    expect(await colour(open.locator('span.flex-1'))).not.toBe(primary)
    expect(await colour(done.locator('span.flex-1'))).not.toBe(await colour(open.locator('span.flex-1')))

    await open.click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/cards/${prefix}-4`)
  })

  test('explains an empty epic and offers the add control', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    await database.insert(card).values({ projectId: id, number: 1, rank: 1, title: 'Empty epic', type: 'epic' })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const issues = page.locator('[data-card-epic-issues]')
    await expect.poll(() => issues.getByText('No issues are linked to this epic yet. Use + to add one or create a new one.').isVisible()).toBe(true)
    expect(await issues.locator('ol').count()).toBe(0)
    expect(await issues.getByRole('button', { name: `Add issue to ${prefix}-1` }).isVisible()).toBe(true)
  })

  test('links an existing issue from another epic through the add field', { timeout: 60_000 }, async () => {
    const { page, id, issues, menu, epicId } = await seedEpic()
    await issues.getByRole('button', { name: `Add issue to ${prefix}-1` }).click()
    const field = menu.getByRole('combobox')
    await expect.poll(() => field.evaluate(el => el === document.activeElement)).toBe(true)
    await expect.poll(() => menu.getByRole('option', { name: /Loose issue/ }).isVisible()).toBe(true)
    // Already linked issues are not offered.
    expect(await menu.getByRole('option', { name: /Render the columns/ }).count()).toBe(0)
    await field.fill('needle')
    const option = menu.getByRole('option', { name: /Needle in another epic/ })
    await expect.poll(() => option.textContent()).toContain('Other epic')
    expect(await menu.getByRole('option', { name: /Loose issue/ }).count()).toBe(0)
    await option.click()
    await expect.poll(() => issues.getByRole('link', { name: `${prefix}-6 Needle in another epic, To do` }).isVisible()).toBe(true)
    await expect.poll(() => issues.getByText('1 of 3', { exact: true }).isVisible()).toBe(true)
    // The field clears and stays open for the next one.
    expect(await field.inputValue()).toBe('')
    expect(await field.evaluate(el => el === document.activeElement)).toBe(true)
    expect((await epicOf(id, 6)).epicId).toBe(epicId)

    await reloadPage(page)
    await expect.poll(() => issues.getByRole('link', { name: `${prefix}-6 Needle in another epic, To do` }).isVisible()).toBe(true)
  })

  test('creates a new issue in the inbox, linked to the epic, from the same field', { timeout: 60_000 }, async () => {
    const { page, id, issues, menu, epicId } = await seedEpic()
    await issues.getByRole('button', { name: `Add issue to ${prefix}-1` }).click()
    const field = menu.getByRole('combobox')
    expect(await menu.getByRole('option', { name: /^Create issue/ }).count()).toBe(0)
    await menu.getByRole('button', { name: 'Type: Issue' }).click()
    await page.getByRole('menuitemradio', { name: 'Bug' }).click()
    await page.getByRole('menuitemradio').first().waitFor({ state: 'detached' })
    await menu.getByRole('button', { name: 'Priority' }).click()
    await page.getByRole('menuitemradio', { name: 'High' }).click()
    await page.getByRole('menuitemradio').first().waitFor({ state: 'detached' })
    await field.fill('Brand new issue')
    await expect.poll(() => menu.getByRole('option', { name: 'Create issue “Brand new issue”' }).isVisible()).toBe(true)
    await menu.getByRole('option', { name: 'Create issue “Brand new issue”' }).click()
    await expect.poll(() => issues.getByRole('link', { name: `${prefix}-7 Brand new issue, To do` }).isVisible()).toBe(true)
    await expect.poll(() => issues.getByText('1 of 3', { exact: true }).isVisible()).toBe(true)
    expect(await field.inputValue()).toBe('')
    const created = await database.select({ priority: card.priority, typeId: card.typeId, epicId: card.epicId, backlogSection: card.backlogSection, type: card.type })
      .from(card).where(and(eq(card.projectId, id), eq(card.number, 7)))
    expect(created).toEqual([{ priority: 'high', typeId: await resolveMainTypeId(database, id, { kind: 'bug' }), epicId, backlogSection: 'inbox', type: 'issue' }])

    await reloadPage(page)
    await expect.poll(() => issues.getByRole('link', { name: `${prefix}-7 Brand new issue, To do` }).isVisible()).toBe(true)
  })

  test('removes an issue from the epic with the keyboard, keeping its status, section and rank', { timeout: 60_000 }, async () => {
    const { page, id, issues, epicId } = await seedEpic()
    // Non-default status and section so a removal that resets them is noticed.
    await database.update(card).set({ statusId: await statusIdOf(database, id, 'in_progress'), backlogSection: 'ready' })
      .where(and(eq(card.projectId, id), eq(card.number, 4)))
    await reloadPage(page)
    const [before] = await database.select({ statusId: card.statusId, backlogSection: card.backlogSection, rank: card.rank })
      .from(card).where(and(eq(card.projectId, id), eq(card.number, 4)))
    expect(before).toMatchObject({ statusId: await statusIdOf(database, id, 'in_progress'), backlogSection: 'ready' })
    const remove = issues.getByRole('button', { name: `Remove ${prefix}-4 from the epic` })
    await expect.poll(() => remove.count()).toBe(1)
    await remove.focus()
    await page.keyboard.press('Enter')

    await expect.poll(() => issues.getByRole('link', { name: new RegExp(`${prefix}-4`) }).count()).toBe(0)
    await expect.poll(() => issues.getByText('1 of 1', { exact: true }).isVisible()).toBe(true)
    await expect.poll(() => issues.getByRole('img', { name: '1 of 1 issues done' }).isVisible()).toBe(true)
    // The list updates optimistically; the PATCH lands after it.
    await expect.poll(async () => (await epicOf(id, 4)).epicId).toBeNull()
    const [after] = await database.select({ statusId: card.statusId, backlogSection: card.backlogSection, rank: card.rank })
      .from(card).where(and(eq(card.projectId, id), eq(card.number, 4)))
    expect(after).toEqual(before)
    await expect.poll(async () => {
      const events = await database.select({ payload: domainEvent.payload }).from(domainEvent)
        .where(and(eq(domainEvent.projectId, id), eq(domainEvent.type, 'card.updated')))
      return events.map(event => event.payload)
    }).toContainEqual({ key: `${prefix}-4`, previous: { epicKey: `${prefix}-1` }, changes: { epicKey: null } })
    // The other row stays linked.
    expect((await epicOf(id, 3)).epicId).toBe(epicId)
  })

  test('picks with the keyboard and closes with Escape back on the add button', { timeout: 60_000 }, async () => {
    const { page, id, issues, menu, epicId } = await seedEpic()
    const add = issues.getByRole('button', { name: `Add issue to ${prefix}-1` })
    await add.click()
    const field = menu.getByRole('combobox')
    await expect.poll(() => menu.getByRole('option').count()).toBe(2)
    // Candidates are CF-5 and CF-6 in order; nothing is highlighted until an arrow key.
    expect(await field.getAttribute('aria-activedescendant')).toBeNull()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => menu.getByRole('option', { selected: true }).allTextContents()).toEqual([expect.stringContaining(`${prefix}-6`)])
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => menu.getByRole('option', { selected: true }).allTextContents()).toEqual([expect.stringContaining(`${prefix}-5`)])
    await page.keyboard.press('Enter')
    await expect.poll(() => issues.getByRole('link', { name: `${prefix}-5 Loose issue, To do` }).isVisible()).toBe(true)
    // The link shows optimistically; the PATCH lands after it.
    await expect.poll(async () => (await epicOf(id, 5)).epicId).toBe(epicId)

    await page.keyboard.press('Escape')
    await expect.poll(() => menu.count()).toBe(0)
    await expect.poll(() => add.evaluate(el => el === document.activeElement)).toBe(true)

    // Clicking outside closes it too, and focus is back on the add button.
    await add.click()
    await expect.poll(() => menu.getByRole('combobox').isVisible()).toBe(true)
    await page.locator('[data-card-fields]').click({ position: { x: 4, y: 4 } })
    await expect.poll(() => menu.count()).toBe(0)
    await expect.poll(() => add.evaluate(el => el === document.activeElement)).toBe(true)
  })

  test('opens the add field as a dropdown anchored to the add button', { timeout: 60_000 }, async () => {
    const { page, issues, menu } = await seedEpic()
    const add = issues.getByRole('button', { name: `Add issue to ${prefix}-1` })
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      // With room below it: near the bottom of the screen the dropdown opens upwards instead.
      await add.evaluate(el => el.scrollIntoView({ block: 'center' }))
      await add.click()
      await menu.getByRole('combobox').waitFor()
      // It floats in an overlay outside the section, below the button and aligned to its right edge.
      expect(await issues.locator('[data-epic-issue-menu]').count()).toBe(0)
      await expect.poll(async () => (await box(menu)).width).toBeGreaterThan(280)
      const [button, panel] = [await box(add), await box(menu)]
      expect(panel.width).toBeLessThanOrEqual(320)
      expect(panel.y).toBeGreaterThanOrEqual(button.y + button.height)
      expect(panel.y).toBeLessThan(button.y + button.height + 24)
      expect(panel.x).toBeGreaterThanOrEqual(0)
      expect(panel.x + panel.width).toBeLessThanOrEqual(width)
      if (width > 400) expect(Math.abs(panel.x + panel.width - (button.x + button.width))).toBeLessThan(12)
      await page.keyboard.press('Escape')
      await expect.poll(() => menu.count()).toBe(0)
    }
  })
  test('styles the dropdown as a quiet bordered panel with a marked active option', { timeout: 60_000 }, async () => {
    const { page, issues, menu } = await seedEpic()
    const border = await themeColor(page, '--ui-border')
    const ring = await themeColor(page, '--cf-ring')
    const primary = await themeColor(page, '--ui-primary')
    const tint = await themeColor(page, '--cf-tint')
    expect(ring).not.toBe(border)

    await issues.getByRole('button', { name: `Add issue to ${prefix}-1` }).click()
    const field = menu.getByRole('combobox')
    await expect.poll(() => field.evaluate(el => el === document.activeElement)).toBe(true)
    // The borderless search row draws no focus outline of its own.
    expect(await field.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('none')
    // The container keeps its hairline border colour while the input inside has focus.
    const panel = menu.locator('xpath=..')
    const shadow = await panel.evaluate(el => getComputedStyle(el).boxShadow)
    expect(shadow).toContain(border)
    expect(shadow).not.toContain(ring)
    expect(await panel.evaluate(el => getComputedStyle(el).borderTopLeftRadius)).toBe('10px')

    const loose = menu.getByRole('option', { name: /Loose issue/ })
    const needle = menu.getByRole('option', { name: /Needle in another epic/ })
    await expect.poll(() => needle.count()).toBe(1)
    // Nothing is active before an arrow key, so no row carries the Enter hint.
    expect(await menu.locator('[data-enter-hint]').count()).toBe(0)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => needle.getAttribute('aria-selected')).toBe('true')
    const style = () => needle.evaluate(el => ({ bg: getComputedStyle(el).backgroundColor, shadow: getComputedStyle(el).boxShadow }))
    // Resolve the primary token at assertion time: the colour mode can still settle after hydration in a full-suite run.
    await expect.poll(async () => (await style()).shadow.includes(await themeColor(page, '--ui-primary'))).toBe(true)
    const active = await style()
    expect(active.bg).toBe(tint)
    expect(active.shadow).toContain('inset')
    expect(await needle.locator('span.truncate').evaluate(el => getComputedStyle(el).fontWeight)).toBe('500')
    expect(await needle.locator('[data-enter-hint]').count()).toBe(1)
    expect(await menu.locator('[data-enter-hint]').count()).toBe(1)
    expect(await needle.locator('[data-enter-hint]').getAttribute('aria-hidden')).toBe('true')
    expect(await needle.textContent()).not.toContain('Other epic')

    await page.keyboard.press('ArrowUp')
    await expect.poll(() => loose.getAttribute('aria-selected')).toBe('true')
    expect(await loose.locator('[data-enter-hint]').count()).toBe(1)
    expect(await needle.locator('[data-enter-hint]').count()).toBe(0)
    expect(await needle.textContent()).toContain('Other epic')
    expect((await style()).bg).not.toBe(tint)
    expect((await style()).shadow).not.toContain(primary)

    // A normal focused input elsewhere still shows the design ring.
    await page.keyboard.press('Escape')
    // Closing the popover hands focus back to its trigger; wait for that before focusing the title, or it steals focus back.
    await expect.poll(() => menu.isVisible()).toBe(false)
    await page.getByRole('heading', { name: 'Board workflow', level: 1 }).click()
    const title = page.getByRole('textbox').first()
    await title.waitFor()
    await expect.poll(() => title.evaluate(el => el === document.activeElement)).toBe(true)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => title.evaluate(el => getComputedStyle(el).boxShadow)).toContain(ring)
  })
})
