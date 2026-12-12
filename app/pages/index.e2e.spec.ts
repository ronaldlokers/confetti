/// <reference types="node" />
import { env } from 'node:process'

import { createPage, waitForHydration } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { inArray } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import type { Locator } from 'playwright-core'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { project } from '~~/server/database/schema/project'
import { createDefaultSections } from '~~/server/services/projects/sections'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
const projectIds: string[] = []
const emails: string[] = []

afterEach(async () => {
  if (projectIds.length) {
    const ids = projectIds.splice(0)
    await database.delete(card).where(inArray(card.projectId, ids))
    await database.delete(project).where(inArray(project.id, ids))
  }

  if (emails.length) {
    await database.delete(user).where(inArray(user.email, emails.splice(0)))
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('project list', { timeout: 30000 }, async () => {
  await setupE2e()

  test('shows an empty state and only projects owned by the user', async () => {
    const page = await createPage('/login')
    const owner = await createTestAccount({ name: 'Project Owner' })
    const otherOwner = await createTestAccount({ name: 'Other Owner' })
    emails.push(owner.email, otherOwner.email)
    await loginTestAccount(page, owner)
    await page.goto(new URL('/', page.url()).href)

    await expect.poll(
      () => page.getByRole('heading', { name: 'No projects yet' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('link', { name: 'Create project' }).count()
    ).toBe(1)

    const owners = await database
      .select({ id: user.id, email: user.email })
      .from(user)
      .where(inArray(user.email, emails))
    const ownerId = owners.find(user => user.email === owner.email)!.id
    const otherOwnerId = owners.find(user => user.email === otherOwner.email)!.id
    const created = await database.insert(project).values([
      { ownerId, name: 'Visible project', prefix: 'VP' },
      { ownerId: otherOwnerId, name: 'Hidden project', prefix: 'HP' }
    ]).returning({ id: project.id })
    projectIds.push(...created.map(project => project.id))

    await page.reload()

    const projectLink = page.getByRole('link', { name: /Visible project VP/ })
    await expect.poll(() => projectLink.isVisible()).toBe(true)
    await expect.poll(
      () => page.locator('[data-project="VP"] div[aria-hidden="true"]').first().innerText()
    ).toBe('VP')
    await expect.poll(() => projectLink.getAttribute('href')).toBe(
      `/projects/${created[0]!.id}`
    )
    await expect.poll(
      () => page.getByText('Hidden project').count()
    ).toBe(0)

    const navigation = page.getByRole('navigation', { name: 'Main navigation' })
    await expect.poll(
      () => navigation.getByRole('link', { name: 'New project' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => navigation.getByRole('link', { name: 'Visible project' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => navigation.getByText('Hidden project').count()
    ).toBe(0)
  })
  test('the header New project button and C lead to the new project page', async () => {
    const page = await createPage('/login')
    const owner = await createTestAccount({ name: 'Shortcut Owner' })
    emails.push(owner.email)
    await loginTestAccount(page, owner)
    const [{ id: ownerId }] = await database.select({ id: user.id }).from(user)
      .where(inArray(user.email, [owner.email])) as [{ id: string }]
    const [created] = await database.insert(project).values({ ownerId, name: 'Shortcut', prefix: 'SC' })
      .returning({ id: project.id })
    projectIds.push(created!.id)
    const url = new URL('/', page.url()).href
    await page.goto(url)
    await waitForHydration(page, url, 'hydration')

    await expect.poll(() => page.locator('[data-new-project]').getAttribute('href')).toBe('/projects/new')
    await page.keyboard.press('c')
    await expect.poll(() => new URL(page.url()).pathname).toBe('/projects/new')
  })
  test('summarises each project with counts derived from its cards', async () => {
    const page = await createPage('/login')
    const owner = await createTestAccount({ name: 'Summary Owner' })
    emails.push(owner.email)
    await loginTestAccount(page, owner)
    const [{ id: ownerId }] = await database.select({ id: user.id }).from(user)
      .where(inArray(user.email, [owner.email])) as [{ id: string }]
    const updatedAt = new Date('2026-12-09T10:00:00Z')
    const [counted, quiet] = await database.insert(project).values([
      { ownerId, name: 'Counted', prefix: 'CT', updatedAt },
      { ownerId, name: 'Quiet', prefix: 'QT', updatedAt }
    ]).returning({ id: project.id })
    projectIds.push(counted!.id, quiet!.id)
    await createDefaultSections(database, counted!.id)
    await createDefaultSections(database, quiet!.id)
    const [, , inProgress] = await database.insert(card).values([
      { projectId: counted!.id, number: 1, rank: 1, type: 'epic', title: 'An epic', updatedAt },
      { projectId: counted!.id, number: 2, rank: 2, title: 'Todo issue', updatedAt },
      { projectId: counted!.id, number: 3, rank: 3, title: 'Query events', status: 'in_progress', updatedAt },
      { projectId: counted!.id, number: 4, rank: 4, title: 'Finished issue', status: 'done', updatedAt },
      { projectId: counted!.id, number: 5, rank: 5, title: 'Other finished', status: 'done', updatedAt },
      { projectId: counted!.id, number: 7, rank: 7, title: 'Second todo', updatedAt },
      { projectId: counted!.id, number: 8, rank: 8, type: 'epic', title: 'Second epic', updatedAt }
    ]).returning({ id: card.id })
    // Tasks belong to an issue and are not counted as issues.
    await database.insert(card).values({
      projectId: counted!.id, number: 6, rank: 6, type: 'task', parentCardId: inProgress!.id, title: 'A task', status: 'done', updatedAt
    })

    await page.goto(new URL('/', page.url()).href)
    const row = page.locator('[data-project="CT"]')
    await expect.poll(() => row.isVisible()).toBe(true)

    await expect.poll(() => row.locator('dl').innerText().then(text => text.replace(/\s+/g, ' ').trim()))
      .toBe('Open 3 In progress 1 Done 2 Epics 2')
    await expect.poll(() => row.getByText('5 issues · 2 epics · updated Dec 9').isVisible()).toBe(true)
    await expect.poll(() => row.getByRole('img', { name: '2 of 5 issues done' }).isVisible()).toBe(true)
    await expect.poll(() => row.getByText('40% of issues done').isVisible()).toBe(true)
    const active = row.getByRole('link', { name: /Query events/ })
    await expect.poll(() => active.getAttribute('href')).toBe('/cards/CT-3')
    await expect.poll(() => active.innerText().then(text => text.replace(/\s+/g, ' '))).toContain('CT-3')
    await expect.poll(() => row.getByRole('link', { name: 'Overview' }).getAttribute('href'))
      .toBe(`/projects/${counted!.id}`)
    await expect.poll(() => row.getByRole('link', { name: 'Board' }).getAttribute('href'))
      .toBe(`/projects/${counted!.id}/board`)
    await expect.poll(() => row.getByRole('link', { name: 'Epics' }).getAttribute('href'))
      .toBe(`/projects/${counted!.id}/epics`)
    await expect.poll(() => page.getByText('2 projects. Pick up where you left off.').isVisible()).toBe(true)

    const quietRow = page.locator('[data-project="QT"]')
    await expect.poll(() => quietRow.getByText('No cards yet').isVisible()).toBe(true)
    await expect.poll(() => quietRow.getByRole('link', { name: 'Create first card' }).getAttribute('href'))
      .toBe(`/projects/${quiet!.id}/backlog`)
    await expect.poll(() => quietRow.locator('dl').count()).toBe(0)
  })

  test('fits a narrow screen without sideways scrolling', async () => {
    const page = await createPage('/login')
    const owner = await createTestAccount({ name: 'Mobile Owner' })
    emails.push(owner.email)
    await loginTestAccount(page, owner)
    const [{ id: ownerId }] = await database.select({ id: user.id }).from(user)
      .where(inArray(user.email, [owner.email])) as [{ id: string }]
    const [created] = await database.insert(project).values({ ownerId, name: 'A project with a rather long name to wrap', prefix: 'LONG' })
      .returning({ id: project.id })
    projectIds.push(created!.id)
    await createDefaultSections(database, created!.id)
    await database.insert(card).values({ projectId: created!.id, number: 1, rank: 1, title: 'A card with a very long title that has to truncate on a phone', status: 'in_progress' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(new URL('/', page.url()).href)

    const row = page.locator('[data-project="LONG"]')
    await expect.poll(() => row.isVisible()).toBe(true)
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    await expect.poll(overflow).toBeLessThanOrEqual(0)
    // The page scrolls inside its panel, so check that nothing inside the card sticks out of the screen.
    const rightmost = () => row.evaluate(element => Math.max(...[...element.querySelectorAll('*')].map(child => child.getBoundingClientRect().right)))
    await expect.poll(rightmost).toBeLessThanOrEqual(390)
    await expect.poll(() => row.getByRole('link', { name: 'Epics' }).isVisible()).toBe(true)
  })

  // Pins the design palette (mockups `.cf` / `.cf.light`) as computed colours.
  const palette = {
    dark: {
      pageBg: 'rgb(11, 6, 34)',
      sidebarBg: 'rgb(21, 16, 51)',
      border: 'rgb(43, 36, 86)',
      text: 'rgb(242, 240, 251)',
      mutedText: 'rgb(179, 174, 208)',
      primaryBg: 'rgb(147, 51, 234)',
      focusRing: 'rgb(216, 180, 254)'
    },
    light: {
      pageBg: 'rgb(247, 246, 251)',
      sidebarBg: 'rgb(255, 255, 255)',
      border: 'rgb(227, 224, 238)',
      text: 'rgb(27, 21, 51)',
      mutedText: 'rgb(85, 80, 110)',
      primaryBg: 'rgb(126, 34, 206)',
      focusRing: 'rgb(147, 51, 234)'
    }
  } as const

  // One account for both modes: sign-up is rate limited.
  test('uses the design palette in dark and light mode', async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    emails.push(account.email)
    await loginTestAccount(page, account)
    await page.goto(new URL('/', page.url()).href)

    const navigation = page.getByRole('navigation', { name: 'Main navigation' })
    const sidebar = navigation.locator('xpath=ancestor::div[contains(@class, "border-e")][1]')
    const heading = page.getByRole('heading', { name: 'No projects yet' })
    const create = page.getByRole('link', { name: 'Create project' })
    await expect.poll(() => create.isVisible()).toBe(true)
    const style = (locator: Locator, property: string) => locator
      .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

    for (const mode of ['dark', 'light'] as const) {
      const expected = palette[mode]
      await page.emulateMedia({ colorScheme: mode })

      await expect.poll(() => style(page.locator('body'), 'background-color')).toBe(expected.pageBg)
      await expect.poll(() => style(sidebar, 'background-color')).toBe(expected.sidebarBg)
      await expect.poll(() => style(sidebar, 'border-inline-end-color')).toBe(expected.border)
      await expect.poll(() => style(heading, 'color')).toBe(expected.text)
      await expect.poll(
        () => style(navigation.getByRole('link', { name: 'New project' }), 'color')
      ).toBe(expected.mutedText)
      await expect.poll(() => style(create, 'background-color')).toBe(expected.primaryBg)

      await create.focus()
      await expect.poll(() => style(create, 'outline-color')).toBe(expected.focusRing)
    }
  })
})
