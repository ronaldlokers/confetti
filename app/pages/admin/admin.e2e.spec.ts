import { eq, ne } from 'drizzle-orm'
import { describe, expect, inject, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { installSetting } from '#server/database/schema/install-setting'
import { createToken } from '#server/services/tokens/personal-access-tokens'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup, type CreatedRows } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { reserveAdministration, withDefaultThemes } from '~~/test/helpers/administration'
import { openPage, waitForIdle } from '~~/test/helpers/page'

let rows: CreatedRows = {}
registerCleanup(() => {
  const created = rows
  rows = {}
  return created
})

async function account(name: string) {
  const created = await createTestAccount({ name })
  rows.emails = [...rows.emails ?? [], created.email]
  const [found] = await database.select().from(user).where(eq(user.email, created.email))
  // Only this test decides who is an administrator, whichever account came first.
  await database.update(user).set({ isAdmin: false }).where(eq(user.id, found!.id))
  return { ...created, id: found!.id }
}

await setupE2e()
reserveAdministration()

describe('administration', () => {
  test('an administrator gives the role; others and API tokens are refused', async () => {
    const admin = await account('Ada Admin')
    const other = await account('Bo Member')
    await database.update(user).set({ isAdmin: false }).where(ne(user.id, admin.id))
    await database.update(user).set({ isAdmin: true }).where(eq(user.id, admin.id))

    const page = await openPage('/login')
    await loginTestAccount(page, other)
    await page.goto(new URL('/admin', page.url()).href)
    await page.getByRole('heading', { name: 'You don’t have access to Administration' }).waitFor()
    const api = (path: string) => new URL(`/api/v1/admin/${path}`, page.url()).href
    expect((await page.request.get(api('users'))).status()).toBe(403)
    expect((await page.request.put(api(`users/${other.id}/admin`))).status()).toBe(403)

    const token = (await createToken(database, admin.id, { name: 'Test', expiresAt: new Date(Date.now() + 60_000), projects: [], canCreateProjects: true }))!
    const withToken = await fetch(new URL('/api/v1/admin/users', inject('e2eHost')), { headers: { authorization: `Bearer ${token.secret}` } })
    expect(withToken.status).toBe(403)

    const own = await openPage('/login')
    await loginTestAccount(own, admin)
    await own.goto(new URL('/', own.url()).href)
    await waitForIdle(own)
    await own.locator('[data-account-menu]').click()
    await own.getByRole('menuitem', { name: 'Administration' }).click()
    const last = own.getByRole('button', { name: `Remove ${admin.name} as administrator` })
    await last.waitFor()
    expect(await last.getAttribute('aria-disabled')).toBe('true')
    await own.locator(`[data-user-row="${other.id}"]`).getByRole('button', { name: /^Make / }).click()
    await own.getByRole('dialog').getByRole('button', { name: 'Make administrator' }).click()
    await own.getByRole('dialog').waitFor({ state: 'hidden' })
    await waitForIdle(own)
    expect(await last.getAttribute('aria-disabled')).toBeNull()
    const [promoted] = await database.select({ isAdmin: user.isAdmin }).from(user).where(eq(user.id, other.id))
    expect(promoted!.isAdmin).toBe(true)
  })

  test('an administrator sets the default theme for the sign-in pages and for people without their own', { timeout: 90_000 }, async () => {
    // Only the dark default: other files run at the same time and read light colours.
    await withDefaultThemes(async () => {
      try {
        const admin = await account('Cy Admin')
        const member = await account('Di Member')
        await database.update(user).set({ isAdmin: true }).where(eq(user.id, admin.id))

        const page = await openPage('/login')
        await loginTestAccount(page, admin)
        await page.goto(new URL('/admin', page.url()).href)
        await waitForIdle(page)
        await page.getByRole('navigation', { name: 'Administration' }).getByRole('link', { name: 'Appearance' }).click()
        const dark = page.getByRole('group', { name: 'Default dark theme' })
        await dark.getByRole('button', { name: 'Nord', exact: true }).click()
        await expect.poll(() => dark.getByRole('button', { name: 'Nord', exact: true }).getAttribute('aria-pressed')).toBe('true')
        // The administrator has no theme of their own, so this page follows.
        await expect.poll(() => page.locator('html').getAttribute('data-dark-theme')).toBe('nord')

        const served = async (from: typeof page) => (await (await from.request.get(new URL('/login', page.url()).href)).text()).match(/<html[^>]*>/)![0]
        const visitor = await openPage('/login')
        expect(await served(visitor)).toContain('data-dark-theme="nord"')

        const own = await openPage('/login')
        await loginTestAccount(own, member)
        await own.goto(new URL('/account', own.url()).href)
        await waitForIdle(own)
        const themes = own.getByRole('group', { name: 'Dark theme' })
        expect(await themes.getByRole('button', { name: 'Nord', exact: true }).getAttribute('aria-pressed')).toBe('true')
        const refused = await own.request.patch(new URL('/api/v1/admin/default-themes', own.url()).href, { data: { darkTheme: 'abyss' } })
        expect(refused.status()).toBe(403)

        await database.update(user).set({ darkTheme: 'dracula' }).where(eq(user.id, member.id))
        expect(await served(own)).toContain('data-dark-theme="dracula"')
      } finally {
        await database.delete(installSetting)
      }
    })
  })
})
