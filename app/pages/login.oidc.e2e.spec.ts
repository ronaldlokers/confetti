import { randomUUID } from 'node:crypto'
import { env } from 'node:process'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, inject, test } from 'vitest'
import { createDatabase } from '~~/server/database'
import { account, user } from '~~/server/database/schema/auth'
import { setupE2e } from '~~/test/e2e'
import { createTestAccount } from '~~/test/fixtures/auth'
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

// What the stand-in provider returns for the next sign-in (test/oidc-provider.ts).
async function nextSignIn(next: NextSignIn) {
  await fetch(`${inject('oidcIssuer')}/test/next`, { method: 'POST', body: JSON.stringify(next) })
}

const profile = (email = `${randomUUID()}@example.com`) => {
  emails.push(email)
  return { sub: randomUUID(), email, email_verified: false, name: 'OIDC Person' }
}

const session = (page: E2ePage) => page.evaluate(async () => (await fetch('/api/auth/get-session')).json())

async function continueWithProvider(page: E2ePage) {
  await page.getByRole('button', { name: 'Continue with Test ID' }).click()
}

describe('OpenID Connect sign-in', async () => {
  await setupE2e()

  test('offers the provider on the register page too', async () => {
    const page = await openPage('/register')
    await expect.poll(() => page.getByRole('button', { name: 'Continue with Test ID' }).isVisible()).toBe(true)
  })

  // Authentik sends email_verified false by default; that must not stop a new account.
  test('creates an account on first sign-in and opens it again after the email changes', async () => {
    const person = profile()
    await nextSignIn(person)
    const page = await openPage('/login')
    await continueWithProvider(page)

    await expect.poll(() => new URL(page.url()).pathname).toBe('/')
    const first = await session(page)
    expect(first.user).toMatchObject({ email: person.email, name: 'OIDC Person' })

    // A new page has no session cookie.
    await nextSignIn({ ...person, email: profile().email })
    const again = await openPage('/login')
    await continueWithProvider(again)

    await expect.poll(() => new URL(again.url()).pathname).toBe('/')
    expect((await session(again)).user.id).toBe(first.user.id)
  })

  test('does not take over an existing verified account with the same email, even when the provider verified it', async () => {
    const existing = await createTestAccount()
    emails.push(existing.email)
    // Better Auth links a verified provider email to a verified local account unless implicit linking is off.
    await database.update(user).set({ emailVerified: true }).where(eq(user.email, existing.email))
    await nextSignIn({ ...profile(existing.email), email_verified: true })
    const page = await openPage('/login')
    await continueWithProvider(page)

    await expect.poll(() => page.getByRole('alert').textContent()).toContain(
      'An account with this email address already exists. Log in with your password, then connect Test ID on the Account page.'
    )
    expect(new URL(page.url()).pathname).toBe('/login')
    expect(await session(page)).toBeNull()

    const [owner] = await database.select({ id: user.id }).from(user).where(eq(user.email, existing.email))
    const linked = await database.select().from(account).where(and(eq(account.userId, owner!.id), eq(account.providerId, 'oidc')))
    expect(linked).toEqual([])
  })

  test('returns to the login page when the person cancels at the provider', async () => {
    await nextSignIn({ error: 'access_denied' })
    const page = await openPage('/login')
    await continueWithProvider(page)

    await expect.poll(() => page.getByRole('alert').textContent()).toContain('Sign-in with Test ID was cancelled.')
    expect(new URL(page.url()).pathname).toBe('/login')
  })

  test('returns to the login page when the provider fails during sign-in', async () => {
    await nextSignIn({ ...profile(), tokenFails: true })
    const page = await openPage('/login')
    await continueWithProvider(page)

    await expect.poll(() => page.getByRole('alert').textContent()).toContain('We couldn\'t sign you in with Test ID. Try again.')
    expect(new URL(page.url()).pathname).toBe('/login')
    expect(await session(page)).toBeNull()
  })

  test('says so when the provider cannot be reached', async () => {
    const page = await openPage('/login')
    // Better Auth answers 404 when discovery has not reached the provider since startup.
    await page.route('**/api/auth/sign-in/social', route => route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'PROVIDER_NOT_FOUND', message: 'Provider not found' })
    }))
    await continueWithProvider(page)

    await expect.poll(() => page.getByRole('alert').textContent()).toContain(
      'We couldn\'t reach Test ID. Try again later, or log in with your password.'
    )
  })
})
