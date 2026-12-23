import { randomUUID } from 'node:crypto'
import { env } from 'node:process'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'

import { auth } from '~~/lib/auth'
import { useDatabase } from './database/index.ts'
import { user } from './database/schema/auth.ts'
import { project } from './database/schema/project.ts'
import { projectMember } from './database/schema/project-member.ts'
import { createInvite, revokeInvite } from './services/projects/invites.ts'
import { INVITE_COOKIE, joinInvite } from './services/projects/join-invite.ts'
import { uniquePrefix } from '../test/helpers/prefix.ts'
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

test('a working invite link lets a new account in while registration is closed, through the cookie', async () => {
  const owner = await auth.api.signUpEmail({ body: newcomer() })
  const [created] = await database.insert(project).values({ ownerId: owner.user.id, name: 'Invite registration', prefix: uniquePrefix() }).returning()
  await database.insert(projectMember).values({ projectId: created!.id, userId: owner.user.id, role: 'owner' })
  const invite = await createInvite(database, owner.user.id, created!.id, { role: 'member', expiresInDays: 1, maxUses: 1 })
  const secret = invite!.path!.slice('/join/'.length)
  env.CONFETTI_ALLOW_REGISTRATION = 'false'

  const person = newcomer()
  const withCookie = (value: string, body = person) => ({ body, headers: new Headers({ cookie: `${INVITE_COOKIE}=${value}` }) })
  await expect(auth.api.signUpEmail({ body: person })).rejects.toMatchObject({ body: { code: 'registration_closed' } })
  await expect(auth.api.signUpEmail(withCookie('not-a-link'))).rejects.toMatchObject({ body: { code: 'registration_closed' } })
  await auth.api.signUpEmail(withCookie(secret))
  expect(await database.select().from(user).where(eq(user.email, person.email))).toHaveLength(1)

  // The link had one use and the first account holds it: a second registration is refused, the first can still join.
  const second = newcomer()
  await expect(auth.api.signUpEmail(withCookie(secret, second))).rejects.toMatchObject({ body: { code: 'registration_closed' } })
  const [first] = await database.select().from(user).where(eq(user.email, person.email))
  expect(await joinInvite(database, first!.id, secret)).toEqual({ projectId: created!.id, joined: true })

  await revokeInvite(database, owner.user.id, created!.id, invite!.id)
  const later = newcomer()
  await expect(auth.api.signUpEmail({ body: later, headers: new Headers({ cookie: `${INVITE_COOKIE}=${secret}` }) })).rejects.toMatchObject({ body: { code: 'registration_closed' } })

  await database.delete(project).where(eq(project.id, created!.id))
  await database.delete(user).where(eq(user.email, person.email))
  await database.delete(user).where(eq(user.id, owner.user.id))
})
