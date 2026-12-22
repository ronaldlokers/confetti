/// <reference types="node" />
import { env } from 'node:process'

import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
let email: string | undefined
let projectId: string | undefined

afterEach(async () => {
  if (projectId) await database.delete(project).where(eq(project.id, projectId))
  if (email) await database.delete(user).where(eq(user.email, email))
  projectId = undefined
  email = undefined
})

afterAll(async () => {
  await database.$client.end()
})

describe('navigation drawer', async () => {
  await setupE2e()

  test('opens from the menu button on a phone, navigates, and closes with Escape back to the button', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    const [created] = await database.insert(project)
      .values({ ownerId: owner!.id, name: 'Confetti app', prefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, created!.id)
    projectId = created!.id
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })

    const menu = page.getByRole('button', { name: 'Open navigation' })
    expect(await menu.count()).toBe(1)
    const drawer = page.getByRole('dialog', { name: 'Navigation' })
    expect(await drawer.count()).toBe(0)
    await menu.click()
    await expect.poll(() => drawer.isVisible()).toBe(true)
    await expect.poll(async () => (await drawer.boundingBox())?.width).toBeLessThanOrEqual(304)
    const nav = drawer.getByRole('navigation', { name: 'Main navigation' })
    await expect.poll(() => nav.getByRole('link', { name: 'Board' }).isVisible()).toBe(true)
    expect(await nav.getByRole('link', { name: 'Epics' }).isVisible()).toBe(true)
    expect(await nav.getByRole('link', { name: 'New project' }).isVisible()).toBe(true)

    // Escape closes it and hands focus back to the menu button.
    await page.keyboard.press('Escape')
    await expect.poll(() => drawer.count()).toBe(0)
    await expect.poll(() => menu.evaluate(el => el === document.activeElement)).toBe(true)

    // Navigating closes it.
    await menu.click()
    await expect.poll(() => drawer.isVisible()).toBe(true)
    await nav.getByRole('link', { name: 'Board' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}/board`)
    await expect.poll(() => drawer.count()).toBe(0)
  })
})
