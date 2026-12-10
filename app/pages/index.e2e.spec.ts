/// <reference types="node" />
import { env } from 'node:process'

import { createPage, setup } from '@nuxt/test-utils/e2e'
import { inArray } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import type { Locator } from 'playwright-core'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { project } from '~~/server/database/schema/project'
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
    await database.delete(project).where(inArray(project.id, projectIds.splice(0)))
  }

  if (emails.length) {
    await database.delete(user).where(inArray(user.email, emails.splice(0)))
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('project list', async () => {
  await setup({ browser: true })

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
      () => projectLink.getByText('VP', { exact: true }).isVisible()
    ).toBe(true)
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
