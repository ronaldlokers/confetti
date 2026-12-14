import { randomUUID } from 'node:crypto'
import { env } from 'node:process'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, inject, test } from 'vitest'
import { createDatabase } from '~~/server/database'
import { account, user } from '~~/server/database/schema/auth'
import { setupE2e } from '~~/test/e2e'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { openPage, type E2ePage } from '~~/test/helpers/page'
import type { NextSignIn } from '~~/test/oidc-provider'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl || new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
const emails: string[] = []

afterEach(async () => {
  await database.delete(user).where(inArray(user.email, emails.splice(0)))
})

afterAll(async () => {
  await database.$client.end()
})

async function nextSignIn(next: NextSignIn) {
  await fetch(`${inject('oidcIssuer')}/test/next`, { method: 'POST', body: JSON.stringify(next) })
}

// Authentik reports email_verified false by default, and the provider email may differ from the Confetti one.
const profile = () => {
  const email = `${randomUUID()}@example.com`
  emails.push(email)
  return { sub: randomUUID(), email, email_verified: false, name: 'OIDC Person' }
}

const session = (page: E2ePage) => page.evaluate(async () => (await fetch('/api/auth/get-session')).json())

const linkedAccounts = (email: string) => database.select({ providerId: account.providerId }).from(account)
  .innerJoin(user, eq(user.id, account.userId))
  .where(and(eq(user.email, email), eq(account.providerId, 'oidc')))

async function openAccountWithPassword() {
  const person = await createTestAccount()
  emails.push(person.email)
  const page = await openPage('/login')
  await loginTestAccount(page, person)
  await page.goto(new URL('/account', page.url()).href, { waitUntil: 'hydration' })
  return { page, person }
}

const row = (page: E2ePage, name: string) => page.getByRole('listitem').filter({ hasText: name })

describe('Sign-in methods on the Account page', async () => {
  await setupE2e()

  test('connects the provider, signs in with it to the same account, and disconnects it', { timeout: 30000 }, async () => {
    const { page, person } = await openAccountWithPassword()
    expect(await row(page, 'Password').textContent()).toContain('Connected')
    expect(await row(page, 'Test ID').textContent()).toContain('Not connected')

    const provider = profile()
    await nextSignIn(provider)
    await page.getByRole('button', { name: 'Connect Test ID', exact: true }).click()

    await expect.poll(() => page.getByRole('button', { name: 'Disconnect Test ID' }).isVisible()).toBe(true)
    expect(new URL(page.url()).pathname).toBe('/account')
    expect(await row(page, 'Test ID').textContent()).toContain('Connected')
    const owner = (await session(page)).user.id

    // A new page has no session cookie.
    await nextSignIn(provider)
    const again = await openPage('/login')
    await again.getByRole('button', { name: 'Continue with Test ID' }).click()
    await expect.poll(() => new URL(again.url()).pathname).toBe('/')
    expect((await session(again)).user.id).toBe(owner)

    await page.getByRole('button', { name: 'Disconnect Test ID' }).click()
    await expect.poll(() => page.getByRole('button', { name: 'Connect Test ID', exact: true }).isVisible()).toBe(true)
    expect(await linkedAccounts(person.email)).toEqual([])
  })

  test('refuses a provider account that is already connected to someone else', { timeout: 30000 }, async () => {
    const taken = profile()
    await nextSignIn(taken)
    const other = await openPage('/login')
    await other.getByRole('button', { name: 'Continue with Test ID' }).click()
    await expect.poll(() => new URL(other.url()).pathname).toBe('/')

    const { page, person } = await openAccountWithPassword()
    await nextSignIn(taken)
    await page.getByRole('button', { name: 'Connect Test ID', exact: true }).click()

    await expect.poll(() => page.getByRole('alert').textContent()).toContain(
      'This Test ID account is already connected to another Confetti account.'
    )
    expect(new URL(page.url()).pathname).toBe('/account')
    expect(await linkedAccounts(person.email)).toEqual([])
    expect(await linkedAccounts(taken.email)).toEqual([{ providerId: 'oidc' }])
  })

  test('keeps the last sign-in method and says why', { timeout: 30000 }, async () => {
    const only = profile()
    await nextSignIn(only)
    const page = await openPage('/login')
    await page.getByRole('button', { name: 'Continue with Test ID' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/')
    await page.goto(new URL('/account', page.url()).href, { waitUntil: 'hydration' })

    expect(await row(page, 'Password').textContent()).toContain('Not connected')
    expect(await page.getByRole('button', { name: 'Disconnect Test ID' }).isDisabled()).toBe(true)
    expect(await row(page, 'Test ID').textContent()).toContain('This is your only sign-in method, so it can\'t be disconnected.')

    // The server enforces the rule, not only the disabled button.
    const [linked] = await database.select({ id: account.id }).from(account)
      .innerJoin(user, eq(user.id, account.userId)).where(eq(user.email, only.email))
    const status = await page.evaluate(async accountId => (await fetch('/api/auth/unlink-account', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId })
    })).status, linked!.id)
    expect(status).toBe(400)
    expect(await linkedAccounts(only.email)).toEqual([{ providerId: 'oidc' }])
  })
})
