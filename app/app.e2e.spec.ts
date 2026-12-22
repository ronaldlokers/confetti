/// <reference types="node" />
import { env } from 'node:process'

import { setupE2e } from '~~/test/e2e'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage, reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()
const siblingPrefix = uniquePrefix()

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
let account: Awaited<ReturnType<typeof createTestAccount>>
let projectId: string
let otherProjectId: string

afterAll(async () => {
  await database.delete(project).where(inArray(project.id, [projectId, otherProjectId]))
  await database.delete(user).where(eq(user.email, account.email))
  await database.$client.end()
})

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

  test('clicking another project in the sidebar opens its overview', async () => {
    const { page } = await signIn('/projects/:id/board')
    const nav = page.getByRole('navigation', { name: 'Main navigation' })

    await nav.getByRole('link', { name: /Sibling/ }).click()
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

  test('the sidebar lists the project pages and marks the active one', async () => {
    const { page, projectId } = await signIn('/projects/:id/board')
    const nav = page.getByRole('navigation', { name: 'Main navigation' })

    await expect.poll(
      () => nav.getByRole('link', { name: 'Board' }).getAttribute('aria-current')
    ).toBe('page')
    await expect.poll(
      () => nav.getByRole('link', { name: 'Board' }).getAttribute('href')
    ).toBe(`/projects/${projectId}/board`)
    await expect.poll(
      () => nav.getByRole('link', { name: 'Overview' }).getAttribute('href')
    ).toBe(`/projects/${projectId}`)
    await expect.poll(
      () => nav.getByRole('link', { name: 'Backlog' }).getAttribute('href')
    ).toBe(`/projects/${projectId}/backlog`)
    await expect.poll(
      () => nav.getByRole('link', { name: 'Epics' }).getAttribute('href')
    ).toBe(`/projects/${projectId}/epics`)
    await expect.poll(
      () => nav.getByRole('link', { name: 'Backlog' }).getAttribute('aria-current')
    ).toBeNull()
    await expect.poll(
      () => nav.getByRole('link', { name: 'Epics' }).getAttribute('aria-current')
    ).toBeNull()
  })

  test.each([
    ['/projects/:id', 'Overview', 'Backlog'],
    ['/projects/:id/backlog', 'Backlog', 'Overview']
  ])('the sidebar marks the active page on %s', async (path, active, inactive) => {
    const { page } = await signIn(path)
    const nav = page.getByRole('navigation', { name: 'Main navigation' })

    await expect.poll(
      () => nav.getByRole('link', { name: active }).getAttribute('aria-current')
    ).toBe('page')
    await expect.poll(
      () => nav.getByRole('link', { name: inactive }).getAttribute('aria-current')
    ).toBeNull()
  })

  test('the project overview shows the project and the sidebar leads to the backlog', async () => {
    const { page, projectId } = await signIn('/projects/:id')
    expect(await page.getByRole('heading', { name: 'Shell project', level: 1 }).count()).toBe(1)

    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Backlog' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}/backlog`)
    await expect.poll(
      () => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Backlog' }).getAttribute('aria-current')
    ).toBe('page')
  })

  test('the backlog route shows the backlog, not the overview', async () => {
    const { page } = await signIn('/projects/:id/backlog')
    await expect.poll(() => page.locator('[data-overview-epics]').count()).toBe(0)
    await expect.poll(() => page.locator('[data-card-layout]').count()).toBe(1)
  })

  test('projects show their key prefix tile in the sidebar and the command palette', async () => {
    const { page } = await signIn('/projects/:id/board')
    const nav = page.getByRole('navigation', { name: 'Main navigation' })
    const tile = nav.locator('[data-project-tile]').filter({ hasText: new RegExp(`^${prefix}$`) })
    await expect.poll(() => tile.count()).toBe(1)
    // The open project's tile is tinted; no folder icon is left in the project list.
    expect(await tile.getAttribute('class')).toContain('bg-tint')
    expect(await nav.locator('[class*="tabler--folder"], [class*="i-tabler-folder"]').count()).toBe(0)

    await signIn('/')
    await expect.poll(() => tile.getAttribute('class')).toContain('bg-accented')

    await page.keyboard.press('j')
    const option = page.getByRole('option', { name: 'Shell project' }).first()
    await expect.poll(() => option.isVisible()).toBe(true)
    expect(await option.locator('[data-project-tile]').allTextContents()).toEqual([prefix])
    await page.keyboard.press('Escape')
  })

  test('the collapsed sidebar stays collapsed after a reload', async () => {
    const { page } = await signIn('/')
    const sidebar = page.locator('div[data-slot="root"][data-collapsed]')
    const width = () => sidebar.evaluate(element => element.getBoundingClientRect().width)

    await expect.poll(width).toBe(240)
    await page.getByRole('button', { name: 'Collapse sidebar' }).click()
    await expect.poll(width).toBe(56)

    await reloadPage(page)
    await expect.poll(width).toBe(56)
    await expect.poll(
      () => page.getByRole('button', { name: 'Expand sidebar' }).isVisible()
    ).toBe(true)
  })

  test('auth pages render without the sidebar', async () => {
    const page = await openPage('/login')
    await page.setViewportSize({ width: 1280, height: 800 })

    await expect.poll(
      () => page.getByRole('heading', { name: 'Log in' }).isVisible()
    ).toBe(true)
    expect(await page.locator('div[data-slot="root"][data-collapsed]').count()).toBe(0)
    expect(await page.getByRole('navigation', { name: 'Main navigation' }).count()).toBe(0)

    await page.goto(new URL('/register', page.url()).href, { waitUntil: 'hydration' })
    await expect.poll(
      () => page.getByRole('heading', { name: 'Create your account' }).isVisible()
    ).toBe(true)
    expect(await page.locator('div[data-slot="root"][data-collapsed]').count()).toBe(0)
  })
})
