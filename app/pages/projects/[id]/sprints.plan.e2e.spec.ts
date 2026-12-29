import { setupE2e } from '~~/test/e2e'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { section } from '~~/server/database/schema/section'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}

registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

async function seed(mode: 'kanban' | 'sprints' = 'kanban') {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  if (mode === 'sprints') await database.update(project).set({ mode }).where(eq(project.id, projectId))
  await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Ready one', backlogSection: 'ready' })
  await page.setViewportSize({ width: 1280, height: 900 })
  return { page, projectId }
}

async function open(page: Page, path: string) {
  await page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
}

const storedMode = async (projectId: string) =>
  (await database.select({ mode: project.mode }).from(project).where(eq(project.id, projectId)))[0]!.mode
const stored = async (projectId: string) =>
  (await database.select({ key: section.key, name: section.name, type: section.type, state: section.sprintState }).from(section)
    .where(eq(section.projectId, projectId)).orderBy(asc(section.position)))
const eventTypes = async (projectId: string, type: string) =>
  (await database.select({ type: domainEvent.type, payload: domainEvent.payload }).from(domainEvent)
    .where(eq(domainEvent.projectId, projectId)).orderBy(asc(domainEvent.occurredAt))).filter(item => item.type === type).map(item => item.payload)
const headings = (page: Page) => page.locator('[data-backlog-list] [data-backlog-section] [data-section-title]').allTextContents()
  .then(texts => texts.map(text => text.trim()))
const focusedIs = (page: Page, selector: string) => page.evaluate(selector => document.activeElement?.matches(selector) ?? false, selector)
const noMenu = (page: Page) => expect.poll(() => page.getByRole('menuitem').count()).toBe(0)

async function openCompletionDialog(page: Page) {
  const button = page.locator('[data-complete-sprint]')
  await expect.poll(() => button.isEnabled()).toBe(true)
  const background = () => button.evaluate(element => getComputedStyle(element).backgroundColor)
  const initial = await background()
  await button.hover()
  expect(await button.evaluate(element => getComputedStyle(element).cursor)).toBe('pointer')
  await expect.poll(background).not.toBe(initial)
  await button.click()
}

describe('switching to sprint mode and planning sprints', { timeout: 120_000 }, async () => {
  await setupE2e()

  test('a kanban project sees no sprint controls: the mode choice in the settings is the only one', async () => {
    const { page, projectId } = await seed()
    // Even a section that is a sprint in the database shows as an ordinary section.
    await database.update(section).set({ type: 'sprint', sprintState: 'planned' }).where(and(eq(section.projectId, projectId), eq(section.key, 'refined')))

    await open(page, `/projects/${projectId}/settings?tab=board`)
    expect(await page.locator('[data-settings-mode-option] input[type="radio"]').count()).toBe(2)
    expect(await page.locator('[data-settings-mode-option="kanban"] input').isChecked()).toBe(true)
    expect(await page.locator('[data-settings-board-section]').isVisible()).toBe(true)

    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])
    expect(await page.locator('[data-sprint-tag]').count()).toBe(0)
    await page.locator('[data-add-section]').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('dialog').getByLabel('Name').waitFor()
    expect(await page.locator('[data-section-type]').count()).toBe(0)
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    for (const key of ['ready', 'refined', 'inbox']) {
      await page.locator(`[data-section-actions="${key}"]`).focus()
      await page.keyboard.press('Enter')
      await page.getByRole('menuitem', { name: 'Rename section' }).waitFor()
      expect(await page.getByRole('menuitem', { name: /Make it a/ }).count()).toBe(0)
      await page.keyboard.press('Escape')
      await noMenu(page)
    }

    // The board is the board of old: columns, no empty state.
    await open(page, `/projects/${projectId}/board`)
    await expect.poll(() => page.locator('[data-board-column]').count()).toBe(3)
    expect(await page.locator('[data-board-no-sprint]').count()).toBe(0)
  })

  test('the owner switches to Sprints by keyboard; the feed section select goes away, the timeline says so, and kanban can be chosen again', async () => {
    const { page, projectId } = await seed()
    await open(page, `/projects/${projectId}/settings?tab=board`)

    await page.locator('[data-settings-mode-option="kanban"] input').focus()
    await page.keyboard.press('ArrowDown')
    expect(await page.locator('[data-settings-mode-option="sprints"] input').isChecked()).toBe(true)
    // The select is for kanban only.
    await expect.poll(() => page.locator('[data-settings-board-section]').count()).toBe(0)
    await page.keyboard.press('Tab')
    expect(await focusedIs(page, '[data-settings-board-save]')).toBe(true)
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByText('The way of working is saved.', { exact: true }).isVisible()).toBe(true)

    expect(await storedMode(projectId)).toBe('sprints')
    expect(await eventTypes(projectId, 'project.mode_changed')).toEqual([{ previousMode: 'kanban', mode: 'sprints' }])

    await open(page, `/projects/${projectId}/settings?tab=board`)
    expect(await page.locator('[data-settings-mode-option="sprints"] input').isChecked()).toBe(true)
    expect(await page.locator('[data-settings-board-section]').count()).toBe(0)

    await open(page, `/projects/${projectId}`)
    await expect.poll(() => page.locator('[data-project-timeline]').innerText().then(text => text.replace(/\s+/g, ' '))).toContain('switched the project to sprints')

    // And back: the select returns with the stored feed section.
    await open(page, `/projects/${projectId}/settings?tab=board`)
    await page.locator('[data-settings-mode-option="sprints"] input').focus()
    await page.keyboard.press('ArrowUp')
    expect(await page.locator('[data-settings-board-section]').inputValue()).toBe('ready')
    await page.locator('[data-settings-board-save]').focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByText('The way of working is saved.', { exact: true }).isVisible()).toBe(true)
    expect(await storedMode(projectId)).toBe('kanban')
    expect((await eventTypes(projectId, 'project.mode_changed')).length).toBe(2)
  })

  test('in sprint mode the owner adds a planned sprint or a list from the dialog, and the planned sprint carries a tag', async () => {
    const { page, projectId } = await seed('sprints')
    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])
    // No sprint, no tag; and the feed section is not pinned in sprint mode.
    expect(await page.locator('[data-sprint-tag], [data-board-tag]').count()).toBe(0)

    await page.locator('[data-add-section]').focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => focusedIs(page, '[data-section-name-input]')).toBe(true)
    expect(await page.locator('[data-section-type-option="sprint"] input').isChecked()).toBe(true)
    await page.getByRole('dialog').getByLabel('Name').fill('Sprint 1')
    await page.keyboard.press('Enter')
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Sprint 1', 'Inbox'])
    await expect.poll(() => page.locator('[data-sprint-tag]').allTextContents().then(texts => texts.map(text => text.trim()))).toEqual(['Planned'])

    await page.locator('[data-add-section]').click()
    await page.getByRole('dialog').getByLabel('Name').fill('Ideas')
    await page.locator('[data-section-type-option="list"] input').check()
    await page.keyboard.press('Enter')
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Sprint 1', 'Ideas', 'Inbox'])
    expect(await page.locator('[data-sprint-tag]').count()).toBe(1)

    expect((await stored(projectId)).map(item => [item.name, item.type, item.state])).toEqual([
      ['Ready', 'list', null], ['Refined', 'list', null], ['Sprint 1', 'sprint', 'planned'], ['Ideas', 'list', null], ['Inbox', 'list', null]
    ])
    expect((await eventTypes(projectId, 'section.created')).filter(payload => (payload as { type?: string }).type === 'sprint')).toHaveLength(1)

    // Reload: still a planned sprint; the timeline names it.
    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => page.locator('[data-sprint-tag]').count()).toBe(1)
    await open(page, `/projects/${projectId}`)
    await expect.poll(() => page.locator('[data-project-timeline]').innerText().then(text => text.replace(/\s+/g, ' '))).toContain('added the sprint Sprint 1')
  })

  test('a list becomes a sprint and back from the section menu; Inbox shows the option disabled with the reason', async () => {
    const { page, projectId } = await seed('sprints')
    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])

    const openMenu = async (key: string) => {
      await page.locator(`[data-section-actions="${key}"]`).focus()
      await page.keyboard.press('Enter')
      await page.getByRole('menuitem', { name: 'Rename section' }).waitFor()
    }

    await openMenu('refined')
    await page.getByRole('menuitem', { name: 'Make it a sprint' }).click()
    await noMenu(page)
    await expect.poll(() => page.locator('[data-backlog-section="refined"] [data-sprint-tag]').count()).toBe(1)
    expect((await stored(projectId)).find(item => item.key === 'refined')).toMatchObject({ type: 'sprint', state: 'planned' })

    await openMenu('refined')
    expect(await page.getByRole('menuitem', { name: 'Make it a sprint' }).count()).toBe(0)
    await page.getByRole('menuitem', { name: 'Make it a list' }).click()
    await noMenu(page)
    await expect.poll(() => page.locator('[data-sprint-tag]').count()).toBe(0)
    expect((await stored(projectId)).find(item => item.key === 'refined')).toMatchObject({ type: 'list', state: null })
    expect((await eventTypes(projectId, 'section.type_changed')).map(payload => (payload as { type: string }).type)).toEqual(['sprint', 'list'])

    // Inbox: visible, disabled, with the reason; pressing it changes nothing.
    await openMenu('inbox')
    const item = page.getByRole('menuitem').filter({ hasText: 'Make it a sprint' })
    expect(await item.getAttribute('aria-disabled')).toBe('true')
    expect(await item.innerText()).toContain('Inbox can\'t be a sprint.')
    await page.keyboard.press('Escape')
    await noMenu(page)
    expect((await stored(projectId)).find(item => item.key === 'inbox')).toMatchObject({ type: 'list', state: null })
    expect(await eventTypes(projectId, 'section.type_changed')).toHaveLength(2)
  })

  test('the board of a sprint project without an active sprint is empty and links to the backlog', async () => {
    const { page, projectId } = await seed('sprints')
    await open(page, `/projects/${projectId}/board`)

    const empty = page.locator('[data-board-no-sprint]')
    await expect.poll(() => empty.isVisible()).toBe(true)
    expect(await empty.innerText()).toContain('No sprint is running')
    // Ready holds a card, but in sprint mode it feeds nothing.
    expect(await page.locator('[data-board-column], [data-board-card], [data-board-source]').count()).toBe(0)

    await page.locator('[data-board-backlog-link]').click()
    await page.waitForURL(`**/projects/${projectId}/backlog`)
  })

  test('starting pins the sprint, includes old done cards and updates the board across a boundary move', async () => {
    const { page, projectId } = await seed('sprints')
    await database.update(section).set({ type: 'sprint', sprintState: 'planned' })
      .where(and(eq(section.projectId, projectId), eq(section.name, 'Refined')))
    await database.insert(card).values({ projectId, number: 2, rank: 2, title: 'Finished', statusId: await statusIdOf(database, projectId, 'done'), backlogSection: 'refined' })
    await open(page, `/projects/${projectId}/backlog`)
    await page.locator('[data-start-sprint="refined"]').click()
    const dialog = page.getByRole('dialog')
    const date = dialog.locator('input[type=date]')
    const suggested = new Date((await date.getAttribute('min'))!)
    suggested.setUTCDate(suggested.getUTCDate() + 14)
    expect(await date.inputValue()).toBe(suggested.toISOString().slice(0, 10))
    await dialog.getByLabel('Name').fill('Sprint 13')
    await date.fill('2099-12-26')
    await dialog.getByRole('button', { name: 'Start sprint' }).click()
    await expect.poll(() => headings(page)).toEqual(['Sprint 13', 'Ready', 'Inbox'])
    expect(await page.locator('[data-section-header]').first().innerText()).toContain('Ends Dec 26')
    const board = page.getByRole('link', { name: 'Open board' })
    await board.click()
    const keys = () => page.locator('[data-board-card]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-board-card')))
    await expect.poll(keys).toEqual([`${prefix}-2`])
    expect(await page.locator('[data-done-toggle]').count()).toBe(0)
    expect(await page.locator('[data-board-source]').innerText()).toContain('Dec 26')
    for (const direction of ['ArrowDown', 'ArrowUp']) {
      await page.locator('[data-board-source] a').click()
      await page.locator('[data-backlog-boundary="refined-ready"]').focus()
      await page.keyboard.press('Space')
      await page.keyboard.press(direction)
      await page.keyboard.press('Space')
      await expect.poll(async () => (await database.select().from(card).where(and(eq(card.projectId, projectId), eq(card.number, 1))))[0]?.backlogSection)
        .toBe(direction === 'ArrowDown' ? 'refined' : 'ready')
      await board.click()
      await expect.poll(keys).toEqual(direction === 'ArrowDown' ? [`${prefix}-1`, `${prefix}-2`] : [`${prefix}-2`])
    }
    await open(page, `/projects/${projectId}`)
    await expect.poll(() => page.locator('[data-project-timeline]').innerText()).toContain('started the sprint Sprint 13')
  })

  test('only one concurrent start succeeds and the other sprint explains why it cannot start', async () => {
    const { page, projectId } = await seed('sprints')
    await database.update(section).set({ type: 'sprint', sprintState: 'planned' })
      .where(and(eq(section.projectId, projectId), inArray(section.key, ['ready', 'refined'])))
    await open(page, `/projects/${projectId}/backlog`)
    const statuses = await page.evaluate(id => Promise.all(['ready', 'refined'].map(async (key) => {
      const response = await fetch(`/api/v1/projects/${id}/sections/${key}/start`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endDate: '2099-12-26' })
      })
      return response.status
    })), projectId)
    expect(statuses.sort()).toEqual([200, 422])
    expect(await eventTypes(projectId, 'section.sprint_started')).toHaveLength(1)
    const items = await stored(projectId)
    expect(items.map(item => item.state)).toEqual(['active', 'planned', null])
    await open(page, `/projects/${projectId}/backlog`)
    expect(await page.locator('[data-start-sprint]').isDisabled()).toBe(true)
    expect(await page.locator('[data-backlog-list]').innerText()).toContain(`Complete ${items[0]!.name} first`)
  })

  test('sprint headers show progress, the next sprint and searchable issues on both screen sizes', async () => {
    const { page, projectId } = await seed('sprints')
    await database.update(section).set({ name: 'Sprint 12', type: 'sprint', sprintState: 'active', startDate: '2026-12-12', endDate: '2026-12-26' })
      .where(and(eq(section.projectId, projectId), eq(section.key, 'ready')))
    await database.update(section).set({ name: 'Sprint 13', type: 'sprint', sprintState: 'planned' })
      .where(and(eq(section.projectId, projectId), eq(section.key, 'refined')))
    await database.insert(card).values([
      { projectId, number: 2, rank: 2, title: 'Finished', statusId: await statusIdOf(database, projectId, 'done'), backlogSection: 'ready' },
      { projectId, number: 3, rank: 3, title: 'Switch a project to sprint mode', backlogSection: 'refined' }
    ])
    await page.emulateMedia({ colorScheme: 'dark' })
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      for (const view of ['board', 'backlog']) {
        await open(page, `/projects/${projectId}/${view}`)
        await page.locator('[data-sprint-progress]').waitFor()
        expect(await page.locator('[data-sprint-progress]').innerText()).toContain('1 of 2 done')
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        expect(await page.locator('[data-complete-sprint]').isVisible()).toBe(true)
      }
    }
    // Board and backlog share one button style; on the board it stays beside Filters with a card open.
    await page.setViewportSize({ width: 1440, height: 900 })
    let style = ''
    for (const path of [`board?card=${prefix}-1`, 'backlog']) {
      await open(page, `/projects/${projectId}/${path}`)
      const complete = page.locator('[data-complete-sprint]')
      await expect.poll(() => complete.isEnabled()).toBe(true)
      const current = () => complete.evaluate(element => `${getComputedStyle(element).backgroundColor} ${getComputedStyle(element).color}`)
      // The button has a colour transition, so the second page's colour is polled.
      if (path === 'backlog') {
        await expect.poll(current).toBe(style)
        continue
      }
      style = await current()
      await page.locator('[data-card-panel-docked]').waitFor()
      const [left, right] = await Promise.all([complete.boundingBox(), page.locator('[data-label-filter]').boundingBox()])
      expect(right!.y).toBe(left!.y)
      expect(right!.x - left!.x - left!.width).toBeCloseTo(8, 0)
    }
    await page.setViewportSize({ width: 390, height: 900 })
    await open(page, `/projects/${projectId}/backlog`)
    expect(await page.locator('[data-sprint-tag]').innerText()).toBe('Next')
    const search = page.getByRole('searchbox')
    await page.getByRole('button', { name: 'Search key or title' }).click()
    expect(await search.evaluate(input => input === document.activeElement)).toBe(true)
    await search.fill(`${prefix}-3`)
    await expect.poll(() => page.locator('[data-card-row]:visible').count()).toBe(1)
    expect(await page.locator('[data-card-row]:visible').innerText()).toContain('Switch a project')
    await search.fill('ready ONE')
    await expect.poll(() => page.locator('[data-card-row]:visible').innerText()).toContain('Ready one')
    await search.press('Escape')
    await expect.poll(() => page.locator('[data-card-row]:visible').count()).toBe(2)
  })

  test('the sprint header wraps instead of squeezing when a card is docked or the page is narrow', async () => {
    const { page, projectId } = await seed('sprints')
    await database.update(section).set({ name: 'Sprint 12 of the party', type: 'sprint', sprintState: 'active', startDate: '2026-12-12', endDate: '2026-12-26' })
      .where(and(eq(section.projectId, projectId), eq(section.key, 'ready')))
    for (const [width, query] of [[1440, `?card=${prefix}-1`], [900, '']] as const) {
      await page.setViewportSize({ width, height: 900 })
      await open(page, `/projects/${projectId}/backlog${query}`)
      if (query) await page.locator('[data-card-panel-docked]').waitFor()
      const header = page.locator('[data-backlog-section="ready"] [data-section-header]')
      await expect.poll(() => header.locator('[data-complete-sprint]').isEnabled()).toBe(true)
      // One line of text is 20px high.
      expect((await header.locator('[data-section-title]').boundingBox())!.height).toBeLessThan(24)
      const menu = (await header.locator('[data-section-actions]').boundingBox())!
      const complete = (await header.locator('[data-complete-sprint]').boundingBox())!
      const apart = menu.x >= complete.x + complete.width || complete.x >= menu.x + menu.width
        || menu.y >= complete.y + complete.height || complete.y >= menu.y + menu.height
      expect(apart, `menu overlaps Complete sprint at ${width}px`).toBe(true)
      const board = header.getByRole('link', { name: 'Open board' })
      expect(await board.evaluate(element => getComputedStyle(element).whiteSpace)).toBe('nowrap')
    }
    // Sprint mode rows on a phone keep the padding inside the status pill.
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, `/projects/${projectId}/backlog`)
    const pill = page.locator('[data-status-pill]').first()
    await pill.waitFor()
    expect(await pill.evaluate(element => getComputedStyle(element).paddingInlineStart)).toBe('8px')
  })

  test('the board suggests the next sprint and completion leaves the board empty', async () => {
    const { page, projectId } = await seed('sprints')
    await database.update(section).set({ type: 'sprint', sprintState: 'active' })
      .where(and(eq(section.projectId, projectId), eq(section.key, 'ready')))
    await database.update(section).set({ type: 'sprint', sprintState: 'planned' })
      .where(and(eq(section.projectId, projectId), eq(section.key, 'refined')))
    await database.insert(card).values({ projectId, number: 2, rank: 2, title: 'Finished', statusId: await statusIdOf(database, projectId, 'done'), backlogSection: 'ready' })
    await open(page, `/projects/${projectId}/board`)
    await openCompletionDialog(page)
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    expect(await dialog.innerText()).toContain('1 done')
    expect(await dialog.innerText()).toContain('1 unfinished')
    expect(await dialog.getByRole('combobox').inputValue()).toBe('refined')
    await dialog.getByRole('button', { name: 'Complete sprint' }).click()
    await page.locator('[data-board-no-sprint]').waitFor()
    expect(await page.locator('[data-board-card]').count()).toBe(0)
    await page.locator('[data-board-backlog-link]').click()
    await expect.poll(() => headings(page)).toEqual(['Refined', 'Inbox'])
    expect(await page.locator('[data-backlog-section="refined"]').innerText()).toContain('Ready one')
    expect(await page.locator('[data-start-sprint]').isEnabled()).toBe(true)
    await open(page, `/projects/${projectId}`)
    await expect.poll(() => page.locator('[data-project-timeline]').innerText()).toContain('completed the sprint Ready')
  })

  test('completion from the backlog suggests Inbox and needs no destination when all cards are done', async () => {
    const { page, projectId } = await seed('sprints')
    await database.update(section).set({ type: 'sprint', sprintState: 'active' })
      .where(and(eq(section.projectId, projectId), eq(section.key, 'ready')))
    const path = `/projects/${projectId}/backlog`
    await open(page, path)
    await openCompletionDialog(page)
    const dialog = page.getByRole('dialog')
    expect(await dialog.getByRole('combobox').inputValue()).toBe('inbox')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await database.update(card).set({ statusId: await statusIdOf(database, projectId, 'done') }).where(eq(card.projectId, projectId))
    await open(page, path)
    await page.locator('[data-complete-sprint]').click()
    await dialog.waitFor()
    expect(await dialog.innerText()).toContain('1 done')
    expect(await dialog.getByRole('combobox').count()).toBe(0)
    await dialog.getByRole('button', { name: 'Complete sprint' }).click()
    await expect.poll(() => headings(page)).toEqual(['Refined', 'Inbox'])
    expect((await stored(projectId)).find(item => item.key === 'ready')?.state).toBe('completed')
  })

  test('only sprint projects link to an empty history', async () => {
    const { page, projectId } = await seed()
    const path = `/projects/${projectId}/backlog`
    await open(page, path)
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])
    const link = page.locator('[data-past-sprints-link]')
    expect(await link.count()).toBe(0)
    await database.update(project).set({ mode: 'sprints' }).where(eq(project.id, projectId))
    await open(page, path)
    await link.click()
    await page.locator('[data-history-empty]').waitFor()
    await page.getByRole('link', { name: 'Back to backlog' }).click()
    await page.waitForURL(`**${path}`)
  })

  test('Kanban keeps completed sprints, newest first, with their actual dates and links to done cards', async () => {
    const { page, projectId } = await seed()
    await database.insert(section).values([
      { projectId, key: 'older', name: 'Sprint 11', position: 0, type: 'sprint', sprintState: 'completed', startDate: '2026-11-28', completedAt: new Date('2026-12-12T12:00Z') },
      { projectId, key: 'newer', name: 'Sprint 12', position: 1, type: 'sprint', sprintState: 'completed', startDate: '2026-12-12', endDate: '2026-12-24', completedAt: new Date('2026-12-26T12:00Z') }
    ])
    const [finished] = await database.insert(card).values([
      { projectId, number: 2, rank: 2, title: 'Reorder backlog sections', statusId: await statusIdOf(database, projectId, 'done'), backlogSection: 'newer' },
      { projectId, number: 3, rank: 3, title: 'Outside the sprint', statusId: await statusIdOf(database, projectId, 'done'), backlogSection: 'inbox' }
    ]).returning()
    await database.insert(domainEvent).values({
      type: 'card.updated', version: 1, actorId: rows.userId!, projectId, aggregateType: 'card', aggregateId: finished!.id,
      payload: { key: `${prefix}-2`, changes: { status: 'done' } }, occurredAt: new Date('2026-12-19T12:00Z')
    })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, `/projects/${projectId}/backlog`)
    await page.locator('[data-past-sprints-link]').click()
    const sprints = page.locator('[data-past-sprint]')
    await expect.poll(() => sprints.count()).toBe(2)
    const newest = sprints.first()
    expect(await newest.innerText()).toContain('Sprint 12')
    expect(await newest.innerText()).toContain('1 done card')
    expect(await newest.locator('time').evaluateAll(nodes => nodes.map(node => node.getAttribute('datetime')))).toEqual([
      '2026-12-12', '2026-12-26T12:00:00.000Z', '2026-12-19T12:00:00.000Z'
    ])
    expect(await newest.getByRole('link').count()).toBe(1)
    await page.setViewportSize({ width: 390, height: 844 })
    const older = sprints.last().getByRole('button')
    expect(await older.getAttribute('aria-expanded')).toBe('false')
    await older.click()
    await page.getByText('No done cards remain in this sprint.').waitFor()
    await newest.getByRole('link').click()
    await page.waitForURL(`**/cards/${prefix}-2`)
  })

  test('the API: sprints need sprint mode, Inbox is no sprint, and other owners get 404', async () => {
    const { page, projectId } = await seed()
    let other: CreatedRows = {}
    const otherPage = await seedCardPage(next => (other = next))
    await open(page, `/projects/${projectId}/backlog`)

    const send = (path: string, method: string, body: unknown) => page.evaluate(async ([path, method, body]) => {
      const response = await fetch(`/api/v1/projects/${path}`, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return response.status
    }, [path, method, body] as const)

    try {
      expect(await send(`${otherPage.projectId}/past-sprints`, 'GET', undefined)).toBe(404)
      expect(await send('invalid/past-sprints', 'GET', undefined)).toBe(404)
      expect(await send(`${otherPage.projectId}/mode`, 'PATCH', { mode: 'sprints' })).toBe(404)
      expect(await send(`${otherPage.projectId}/sections/refined/type`, 'PATCH', { type: 'sprint' })).toBe(404)
      expect(await storedMode(otherPage.projectId)).toBe('kanban')
      expect(await send('not-a-uuid/mode', 'PATCH', { mode: 'sprints' })).toBe(404)
      expect(await send(`${projectId}/mode`, 'PATCH', { mode: 'scrum' })).toBe(400)

      // Kanban: no sprints, however they are asked for.
      expect(await send(`${projectId}/sections`, 'POST', { name: 'Sprint', type: 'sprint' })).toBe(422)
      expect(await send(`${projectId}/sections/refined/type`, 'PATCH', { type: 'sprint' })).toBe(422)
      expect(await send(`${projectId}/sections/refined/type`, 'PATCH', { type: 'list' })).toBe(200)
      expect((await stored(projectId)).map(item => item.type)).toEqual(['list', 'list', 'list'])

      expect(await send(`${projectId}/mode`, 'PATCH', { mode: 'sprints' })).toBe(200)
      expect(await send(`${projectId}/sections/inbox/type`, 'PATCH', { type: 'sprint' })).toBe(422)
      expect(await send(`${projectId}/sections/nope/type`, 'PATCH', { type: 'sprint' })).toBe(404)
      // Sprint mode has no feed section to choose.
      expect(await send(`${projectId}/board`, 'PATCH', { sectionKey: 'refined' })).toBe(422)
      expect(await send(`${projectId}/sections/refined/type`, 'PATCH', { type: 'sprint' })).toBe(200)
    } finally {
      await otherPage.page.close()
      await database.delete(project).where(eq(project.id, otherPage.projectId))
      await database.delete(user).where(eq(user.email, other.email!))
    }
  })
})
