/// <reference types="node" />

import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { database, registerCleanup } from '~~/test/e2e-cleanup'
import { user } from '~~/server/database/schema/auth'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

let email: string | undefined
let projectId: string | undefined

registerCleanup(() => {
  const rows = { projectId, email }
  projectId = undefined
  email = undefined
  return rows
})

describe('phone shell', async () => {
  await setupE2e()

  test('has the bottom bar below the content, and the switcher, bell and account in the header', { timeout: 60_000 }, async () => {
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

    const bar = page.getByRole('navigation', { name: 'Main navigation' })
    expect(await bar.getByRole('link').allInnerTexts()).toEqual(['Overview', 'Plan', 'Board', 'Settings'])
    expect(await bar.locator('[aria-current="page"]').innerText()).toBe('Plan')
    // At the bottom edge, full width, with the page ending above it.
    const box = (await bar.boundingBox())!
    expect([box.x, box.width, Math.round(box.y + box.height)]).toEqual([0, 390, 844])
    const main = (await page.locator('main').boundingBox())!
    expect(main.y + main.height).toBeLessThanOrEqual(box.y)

    expect(await page.getByRole('navigation', { name: 'Plan' }).getByRole('link', { name: 'Epics' }).isVisible()).toBe(true)
    expect(await page.getByRole('button', { name: 'Search or jump to…' }).isVisible()).toBe(true)
    expect(await page.getByRole('button', { name: 'Notifications' }).isVisible()).toBe(true)
    // New issue is the header's "+", not a bar over the backlog.
    const plus = (await page.getByRole('button', { name: 'New issue' }).boundingBox())!
    expect(plus.y).toBeLessThan(150)
    expect(plus.width).toBeLessThan(60)

    await bar.getByRole('link', { name: 'Board' }).click()
    await expect.poll(() => bar.locator('[aria-current="page"]').innerText()).toBe('Board')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    await page.locator('[data-project-switcher]').click()
    await expect.poll(() => page.getByRole('menuitem', { name: 'New project' }).isVisible()).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('menuitem').count()).toBe(0)
    await page.locator('[data-account-menu]').click()
    await expect.poll(() => page.getByRole('menuitem', { name: 'Log out' }).isVisible()).toBe(true)
    expect(await page.getByRole('menuitem', { name: 'Account' }).isVisible()).toBe(true)
  })
})
