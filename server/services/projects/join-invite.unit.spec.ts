import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectInvite } from '#server/database/schema/project-invite'
import { projectMember } from '#server/database/schema/project-member'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createInvite } from './invites'
import { InviteUnavailableError, inviteWorks, joinInvite, previewInvite } from './join-invite'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl) throw new Error('CONFETTI_DATABASE_URL is required to run database tests')

const database = createDatabase(databaseUrl)
const userIds: string[] = []
const projectIds: string[] = []

afterAll(async () => {
  for (const id of projectIds) await database.delete(project).where(eq(project.id, id))
  for (const id of userIds) await database.delete(user).where(eq(user.id, id))
  await database.$client.end()
})

async function createUser(name = 'Newcomer') {
  const id = randomUUID()
  await database.insert(user).values({ id, name, email: `join-${id}@example.com` })
  userIds.push(id)
  return id
}

async function setup(input: { role?: 'member' | 'viewer', maxUses?: number } = {}) {
  const owner = await createUser('Mila')
  const [created] = await database.insert(project).values({ ownerId: owner, name: 'Secret Party', prefix: uniquePrefix() }).returning()
  projectIds.push(created!.id)
  await database.insert(projectMember).values({ projectId: created!.id, userId: owner, role: 'owner' })
  const invite = await createInvite(database, owner, created!.id, { role: input.role ?? 'member', expiresInDays: 7, maxUses: input.maxUses ?? 1 })
  const secret = invite!.path!.slice('/join/'.length)
  return { owner, projectId: created!.id, inviteId: invite!.id, secret }
}

const roleOf = async (projectId: string, userId: string) =>
  (await database.select().from(projectMember).where(eq(projectMember.projectId, projectId))).find(row => row.userId === userId)?.role

const usesOf = async (inviteId: string) => (await database.select({ uses: projectInvite.uses }).from(projectInvite).where(eq(projectInvite.id, inviteId)))[0]!.uses

test('joining gives the link role and counts one use', async () => {
  const { projectId, inviteId, secret } = await setup({ role: 'viewer', maxUses: 3 })
  const person = await createUser()
  expect(await joinInvite(database, person, secret)).toEqual({ projectId, joined: true })
  expect(await roleOf(projectId, person)).toBe('viewer')
  expect(await usesOf(inviteId)).toBe(1)
})

test('someone already in the project keeps their role and the link is not used up', async () => {
  const { owner, projectId, inviteId, secret } = await setup()
  expect(await joinInvite(database, owner, secret)).toEqual({ projectId, joined: false })
  expect(await roleOf(projectId, owner)).toBe('owner')
  expect(await usesOf(inviteId)).toBe(0)
})

test('a single-use link works once, also for two people at the same moment', async () => {
  const { inviteId, secret, projectId } = await setup()
  const people = await Promise.all([createUser(), createUser(), createUser()])
  const results = await Promise.allSettled(people.map(person => joinInvite(database, person, secret)))
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.filter(result => result.status === 'rejected').map(result => (result as PromiseRejectedResult).reason)).toEqual([
    expect.any(InviteUnavailableError),
    expect.any(InviteUnavailableError)
  ])
  expect(await usesOf(inviteId)).toBe(1)
  const members = await database.select().from(projectMember).where(eq(projectMember.projectId, projectId))
  expect(members).toHaveLength(2)
})

test.each([
  ['revoked', { revokedAt: new Date() }],
  ['expired', { expiresAt: new Date(Date.now() - 1000) }],
  ['used', { uses: 1 }]
] as const)('a %s link refuses and gives out nothing', async (state, change) => {
  const { inviteId, secret, projectId } = await setup()
  await database.update(projectInvite).set(change).where(eq(projectInvite.id, inviteId))
  const person = await createUser()

  expect(await previewInvite(database, secret, person)).toEqual({ state })
  expect(await inviteWorks(database, secret)).toBe(false)
  await expect(joinInvite(database, person, secret)).rejects.toMatchObject({ state })
  expect(await roleOf(projectId, person)).toBeUndefined()
})

test('an unknown secret and the link of an archived project are invalid', async () => {
  expect(await previewInvite(database, 'nope')).toEqual({ state: 'invalid' })
  await expect(joinInvite(database, await createUser(), 'nope')).rejects.toMatchObject({ state: 'invalid' })

  const { projectId, secret } = await setup()
  await database.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId))
  expect(await previewInvite(database, secret)).toEqual({ state: 'invalid' })
  expect(await inviteWorks(database, secret)).toBe(false)
})

test('a working link shows the project, role and creator; the id only to a member', async () => {
  const { owner, projectId, secret } = await setup()
  const stranger = await createUser()
  const shown = { state: 'active', role: 'member', createdBy: 'Mila', member: false }
  expect(await previewInvite(database, secret)).toMatchObject({ ...shown, project: { id: null, name: 'Secret Party' } })
  expect(await previewInvite(database, secret, stranger)).toMatchObject({ ...shown, project: { id: null } })
  expect(await previewInvite(database, secret, owner)).toMatchObject({ member: true, project: { id: projectId } })
})
