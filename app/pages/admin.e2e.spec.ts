import { eq, ne } from 'drizzle-orm'
import { describe, expect, inject, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { createToken } from '#server/services/tokens/personal-access-tokens'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup, type CreatedRows } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { reserveAdministration } from '~~/test/helpers/administration'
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
})
