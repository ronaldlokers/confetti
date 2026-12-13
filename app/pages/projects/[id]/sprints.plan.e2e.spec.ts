import { waitForHydration } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { and, asc, eq } from 'drizzle-orm'
import type { Page } from 'playwright-core'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { section } from '~~/server/database/schema/section'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'

let rows: CreatedRows = {}

registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

async function seed(mode: 'kanban' | 'sprints' = 'kanban') {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked))
  if (mode === 'sprints') await database.update(project).set({ mode }).where(eq(project.id, projectId))
  await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Ready one', backlogSection: 'ready' })
  await page.setViewportSize({ width: 1280, height: 900 })
  return { page, projectId }
}

async function open(page: Page, path: string) {
  await page.goto(new URL(path, page.url()).href)
  await waitForHydration(page, new URL(path, page.url()).pathname, 'hydration')
}

const storedMode = async (projectId: string) =>
  (await database.select({ mode: project.mode }).from(project).where(eq(project.id, projectId)))[0]!.mode
const stored = async (projectId: string) =>
  (await database.select({ key: section.key, name: section.name, type: section.type, state: section.sprintState }).from(section)
    .where(eq(section.projectId, projectId)).orderBy(asc(section.position)))
const eventTypes = async (projectId: string, type: string) =>
  (await database.select({ type: domainEvent.type, payload: domainEvent.payload }).from(domainEvent)
    .where(eq(domainEvent.projectId, projectId)).orderBy(asc(domainEvent.occurredAt))).filter(item => item.type === type).map(item => item.payload)
const headings = (page: Page) => page.locator('[data-backlog-list] [data-backlog-section] [role="heading"]').allTextContents()
  .then(texts => texts.map(text => text.trim()))
const focusedIs = (page: Page, selector: string) => page.evaluate(selector => document.activeElement?.matches(selector) ?? false, selector)
const noMenu = (page: Page) => expect.poll(() => page.getByRole('menuitem').count()).toBe(0)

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
