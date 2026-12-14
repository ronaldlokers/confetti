import { randomUUID } from 'node:crypto'
import { env } from 'node:process'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'

import { auth } from '~~/lib/auth'
import { useDatabase } from './database/index.ts'
import { user } from './database/schema/auth.ts'
import { registrationOpen } from './registration.ts'

const database = useDatabase()
const existing = { name: 'Existing Person', email: `${randomUUID()}@example.com`, password: 'confetti-test-password' }
const newcomer = () => ({ name: 'Newcomer', email: `${randomUUID()}@example.com`, password: 'confetti-test-password' })

beforeAll(async () => {
  await auth.api.signUpEmail({ body: existing })
})

afterEach(() => {
  delete env.CONFETTI_ALLOW_REGISTRATION
})

afterAll(async () => {
  await database.delete(user).where(eq(user.email, existing.email))
})

test('registration is open by default', async () => {
  const person = newcomer()
  await auth.api.signUpEmail({ body: person })
  await database.delete(user).where(eq(user.email, person.email))
})

test('refuses new accounts when closed, and existing people still sign in', async () => {
  env.CONFETTI_ALLOW_REGISTRATION = 'false'
  const person = newcomer()

  await expect(auth.api.signUpEmail({ body: person })).rejects.toMatchObject({ body: { code: 'registration_closed' } })
  expect(await database.select().from(user).where(eq(user.email, person.email))).toEqual([])

  const signedIn = await auth.api.signInEmail({ body: { email: existing.email, password: existing.password } })
  expect(signedIn.user.email).toBe(existing.email)
})

test('allows the first account on an empty installation even when closed', async () => {
  env.CONFETTI_ALLOW_REGISTRATION = 'false'
  // A stand-in for an empty user table: emptying the shared test database would disturb other specs.
  const empty = { select: () => ({ from: () => ({ limit: async () => [] }) }) } as unknown as Parameters<typeof registrationOpen>[0]

  expect(await registrationOpen()).toBe(false)
  expect(await registrationOpen(empty)).toBe(true)
})
