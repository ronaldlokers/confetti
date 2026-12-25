/// <reference types="node" />

import { setupE2e } from '~~/test/e2e'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { database, deleteCreatedRows } from '~~/test/e2e-cleanup'
import { user } from '~~/server/database/schema/auth'
import { project } from '~~/server/database/schema/project'
import { section } from '~~/server/database/schema/section'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage, reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()
const siblingPrefix = uniquePrefix()

let account: Awaited<ReturnType<typeof createTestAccount>>
let projectId: string
let otherProjectId: string

afterAll(() => deleteCreatedRows({ email: account?.email }))

describe('application shell', async () => {
  await setupE2e()

  beforeAll(async () => {
    account = await createTestAccount({ name: 'Shell Tester' })
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    const [created] = await database.insert(project)
      .values({ ownerId: owner!.id, name: 'Shell project', prefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, created!.id)
    projectId = created!.id
    const [other] = await database.insert(project)
      .values({ ownerId: owner!.id, name: 'Sibling', prefix: siblingPrefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, other!.id)
    otherProjectId = other!.id
  })

  // Sign-in is rate limited, so every test shares one logged-in page.
  let shared: Page

  async function signIn(path = '/') {
    if (!shared) {
      shared = await openPage('/login')
      await shared.setViewportSize({ width: 1280, height: 800 })
      await loginTestAccount(shared, account)
    }
    await shared.goto(new URL(path.replace(':id', projectId), shared.url()).href, { waitUntil: 'hydration' })
    // The server-rendered page is visible before its shortcuts work; wait until the app is interactive.
    return { page: shared, projectId }
  }

  const isDark = (page: Awaited<ReturnType<typeof signIn>>['page']) =>
    page.locator('html').evaluate(element => element.classList.contains('dark'))

  test.each([
    ['J', 'j'],
    ['Ctrl+K', 'Control+k']
  ])('opens the command palette with %s and jumps to a project page', async (_name, key) => {
    const { page, projectId } = await signIn('/')
    // The search button hints the design's J shortcut.
    expect(await page.getByRole('button', { name: /Search/ }).first().locator('kbd').allTextContents()).toEqual(['J'])

    await page.getByRole('link', { name: 'Shell project' }).first().waitFor()
    await page.keyboard.press(key)
    const input = page.getByPlaceholder('Type a project or action…')
    await expect.poll(() => input.isVisible()).toBe(true)
    // The palette focuses its input a moment after it opens; keys typed before that go to the page.
    await expect.poll(() => input.evaluate(element => element === document.activeElement)).toBe(true)

    await input.pressSequentially('shell')
    // The list re-filters while typing; click only once the other project is gone.
    await expect.poll(() => page.getByRole('option', { name: 'Sibling' }).count()).toBe(0)
    await page.getByRole('option', { name: 'Shell project' }).first().click()

    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}`)
  })

  test('the project switcher opens another project on its overview', async () => {
    const { page } = await signIn('/projects/:id/board')
    const nav = page.getByRole('navigation', { name: 'Main navigation' })

    await page.getByRole('button', { name: /Shell project, switch project/ }).click()
    await page.getByRole('menuitem', { name: /Sibling/ }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${otherProjectId}`)
    await expect.poll(
      () => nav.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')
    ).toBe('page')
  })

  test('the palette theme item changes the color mode', async () => {
    const { page } = await signIn('/')
    const wasDark = await isDark(page)

    await page.getByRole('button', { name: 'Search or jump to…' }).click()
    await page.getByPlaceholder('Type a project or action…').pressSequentially(wasDark ? 'Light' : 'Dark')
    const option = page.getByRole('option', { name: wasDark ? 'Light' : 'Dark', exact: true })
    await expect.poll(() => option.isVisible()).toBe(true)
    await option.click()

    await expect.poll(() => isDark(page)).toBe(!wasDark)
  })

  test('the rail lists the project pages and marks the active one', async () => {
    const { page, projectId } = await signIn('/projects/:id/board')
    const nav = page.getByRole('navigation', { name: 'Main navigation' })
    const links = () => nav.getByRole('link').evaluateAll(items => items.map(item =>
      [item.textContent!.trim(), item.getAttribute('href'), item.getAttribute('aria-current')]))

    const base = `/projects/${projectId}`
    await expect.poll(links).toEqual([
      ['Overview', base, null],
      ['Plan', `${base}/backlog`, null],
      ['Board', `${base}/board`, 'page'],
      ['Settings', `${base}/settings`, null]
    ])
    // Plan tabs belong to the Plan pages only.
    expect(await page.getByRole('navigation', { name: 'Plan' }).count()).toBe(0)

    await nav.getByRole('link', { name: 'Overview' }).click()
    await expect.poll(() => nav.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page')
    expect(await page.getByRole('heading', { name: 'Shell project', level: 1 }).count()).toBe(1)
  })

  test('Plan opens the last used sub-tab, also after a reload', async () => {
    const { page, projectId } = await signIn('/projects/:id/backlog')
    const nav = page.getByRole('navigation', { name: 'Main navigation' })
    const plan = page.getByRole('navigation', { name: 'Plan' })
    const current = () => plan.getByRole('link').evaluateAll(items => items.map(item =>
      [item.textContent!.trim(), item.getAttribute('aria-current')]))

    // A kanban project without sprint history has no Sprints tab.
    await expect.poll(current).toEqual([['Backlog', 'page'], ['Epics', null]])
    await plan.getByRole('link', { name: 'Epics' }).click()
    await expect.poll(current).toEqual([['Backlog', null], ['Epics', 'page']])
    expect(await nav.getByRole('link', { name: 'Plan' }).getAttribute('aria-current')).toBe('page')

    await nav.getByRole('link', { name: 'Board' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}/board`)
    await reloadPage(page)
    expect(await nav.getByRole('link', { name: 'Plan' }).getAttribute('href')).toBe(`/projects/${projectId}/epics`)

    // A remembered tab this project does not have falls back to the backlog.
    await page.context().addCookies([{ name: 'confetti-plan-tab', value: 'past-sprints', url: page.url() }])
    await reloadPage(page)
    expect(await nav.getByRole('link', { name: 'Plan' }).getAttribute('href')).toBe(`/projects/${projectId}/backlog`)
  })

  test('a sprint project has a Sprints tab for its past sprints', async () => {
    await database.update(project).set({ mode: 'sprints' }).where(eq(project.id, otherProjectId))
    const { page } = await signIn(`/projects/${otherProjectId}/backlog`)
    const plan = page.getByRole('navigation', { name: 'Plan' })

    await plan.getByRole('link', { name: 'Sprints' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${otherProjectId}/past-sprints`)
    await expect.poll(() => plan.getByRole('link', { name: 'Sprints' }).getAttribute('aria-current')).toBe('page')
  })

  test('a kanban project with sprint history keeps its Sprints tab', async () => {
    await database.insert(section).values({ projectId: otherProjectId, key: 'old', name: 'Sprint 1', position: 9, type: 'sprint', sprintState: 'completed', completedAt: new Date() })
    await database.update(project).set({ mode: 'kanban' }).where(eq(project.id, otherProjectId))
    const { page } = await signIn(`/projects/${otherProjectId}/epics`)

    await expect.poll(() => page.getByRole('navigation', { name: 'Plan' }).getByRole('link', { name: 'Sprints' }).count()).toBe(1)
  })

  test('an open archived project is in the switcher until you leave it', async () => {
    await database.update(project).set({ archivedAt: new Date() }).where(eq(project.id, otherProjectId))
    const { page } = await signIn(`/projects/${otherProjectId}`)
    const options = () => page.getByRole('menuitem', { name: /Sibling/ })

    await page.locator('[data-project-switcher]').click()
    await expect.poll(() => options().count()).toBe(1)
    expect(await page.locator('[data-project-archived]').count()).toBe(1)

    await signIn('/projects/:id')
    await page.locator('[data-project-switcher]').click()
    await page.getByRole('menuitem', { name: 'All projects' }).waitFor()
    expect(await options().count()).toBe(0)
  })

  test('the backlog route shows the backlog, not the overview', async () => {
    const { page } = await signIn('/projects/:id/backlog')
    await expect.poll(() => page.locator('[data-overview-epics]').count()).toBe(0)
    await expect.poll(() => page.locator('[data-card-layout]').count()).toBe(1)
  })

  test('projects show their key prefix tile in the switcher and the command palette', async () => {
    const { page } = await signIn('/projects/:id/board')
    const tile = page.locator('[data-project-switcher] [data-project-tile]')
    await expect.poll(() => tile.textContent()).toBe(prefix)

    await page.keyboard.press('j')
    const option = page.getByRole('option', { name: 'Shell project' }).first()
    await expect.poll(() => option.isVisible()).toBe(true)
    expect(await option.locator('[data-project-tile]').allTextContents()).toEqual([prefix])
    await page.keyboard.press('Escape')
  })

  test('outside a project there is no rail, and the bar names the page', async () => {
    const { page } = await signIn('/inbox')
    await expect.poll(() => page.locator('[data-page-title]').textContent()).toBe('Inbox')
    expect(await page.getByRole('navigation', { name: 'Main navigation' }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'All projects, switch project' }).count()).toBe(1)
  })

  test('the bar fits a narrow desktop', async () => {
    const { page } = await signIn('/projects/:id/backlog')
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect.poll(() => page.getByRole('button', { name: 'Account menu, Shell Tester' }).boundingBox()
      .then(box => box!.x + box!.width <= 1024)).toBe(true)
    await page.setViewportSize({ width: 1280, height: 800 })
  })

  test('auth pages render without the sidebar', async () => {
    const page = await openPage('/login')
    await page.setViewportSize({ width: 1280, height: 800 })

    await expect.poll(
      () => page.getByRole('heading', { name: 'Log in' }).isVisible()
    ).toBe(true)
    expect(await page.getByRole('navigation', { name: 'Main navigation' }).count()).toBe(0)

    await page.goto(new URL('/register', page.url()).href, { waitUntil: 'hydration' })
    await expect.poll(
      () => page.getByRole('heading', { name: 'Create your account' }).isVisible()
    ).toBe(true)
    expect(await page.getByRole('button', { name: /Account menu/ }).count()).toBe(0)
  })
})
