import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectInvite } from '#server/database/schema/project-invite'
import { projectMember } from '#server/database/schema/project-member'
import type { ProjectMemberRole } from '#shared/constants/project'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { ArchivedProjectError } from './archive-project'
import { createInvite, listInvites, revokeInvite } from './invites'
import { ProjectForbiddenError } from './project-access'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl) throw new Error('CONFETTI_DATABASE_URL is required to run database tests')

const database = createDatabase(databaseUrl)
const userIds: string[] = []
const projectIds: string[] = []
const DAY = 86_400_000

afterAll(async () => {
  for (const id of projectIds) await database.delete(project).where(eq(project.id, id))
  for (const id of userIds) await database.delete(user).where(eq(user.id, id))
  await database.$client.end()
})

async function createUser(name = 'Inviter') {
  const id = randomUUID()
  await database.insert(user).values({ id, name, email: `invite-${id}@example.com` })
  userIds.push(id)
  return id
}

async function setup(role: ProjectMemberRole = 'owner') {
  const actor = await createUser()
  const [created] = await database.insert(project).values({ ownerId: actor, name: 'Invites', prefix: uniquePrefix() }).returning()
  projectIds.push(created!.id)
  await database.insert(projectMember).values({ projectId: created!.id, userId: actor, role })
  return { actor, projectId: created!.id }
}

const input = { role: 'member', expiresInDays: 7, maxUses: 1 } as const

test('an Owner creates a link and gets it back from the list while it works', async () => {
  const { actor, projectId } = await setup()
  const created = await createInvite(database, actor, projectId, { role: 'viewer', expiresInDays: 30, maxUses: 5 })
  expect(created).toMatchObject({ role: 'viewer', status: 'active', maxUses: 5, uses: 0, createdBy: 'Inviter' })
  expect(created!.path).toMatch(/^\/join\/[A-Za-z0-9_-]{43}$/)
  expect(created!.path!.slice(6, 10)).toBe(created!.hint)
  expect(new Date(created!.expiresAt).getTime() - Date.now()).toBeGreaterThan(29 * DAY)

  const [listed] = (await listInvites(database, actor, projectId))!
  expect(listed).toEqual(created)
})

test('the database holds a hash and a ciphertext, never the secret', async () => {
  const { actor, projectId } = await setup()
  const created = await createInvite(database, actor, projectId, input)
  const secret = created!.path!.slice('/join/'.length)
  const [row] = await database.select().from(projectInvite).where(eq(projectInvite.id, created!.id))
  expect(JSON.stringify(row)).not.toContain(secret)
  expect(row!.secretHash).toMatch(/^[0-9a-f]{64}$/)
})

test('only an Owner creates, lists or revokes', async () => {
  for (const role of ['member', 'viewer'] as const) {
    const { actor, projectId } = await setup(role)
    await expect(createInvite(database, actor, projectId, input)).rejects.toBeInstanceOf(ProjectForbiddenError)
    await expect(listInvites(database, actor, projectId)).rejects.toBeInstanceOf(ProjectForbiddenError)
    await expect(revokeInvite(database, actor, projectId, randomUUID())).rejects.toBeInstanceOf(ProjectForbiddenError)
  }
  const { projectId } = await setup()
  const stranger = await createUser('Stranger')
  expect(await createInvite(database, stranger, projectId, input)).toBeUndefined()
  expect(await listInvites(database, stranger, projectId)).toBeUndefined()
  expect(await revokeInvite(database, stranger, projectId, randomUUID())).toBeUndefined()
})

test('a link cannot give the Owner role', async () => {
  const { actor, projectId } = await setup()
  await expect(createInvite(database, actor, projectId, { ...input, role: 'owner' } as never)).rejects.toThrow()
  const { projectId: other } = await setup()
  await expect(database.insert(projectInvite).values({
    projectId: other, role: 'owner' as never, hint: 'abcd', secretHash: 'a'.repeat(64), secretCipher: 'x', maxUses: 1, expiresAt: new Date(Date.now() + DAY)
  })).rejects.toMatchObject({ cause: { constraint: 'project_invite_role_valid' } })
})

test('revoking stops the link at once and keeps it listed as revoked', async () => {
  const { actor, projectId } = await setup()
  const created = await createInvite(database, actor, projectId, input)
  expect(await revokeInvite(database, actor, projectId, created!.id)).toBe(true)
  const [listed] = (await listInvites(database, actor, projectId))!
  expect(listed).toMatchObject({ id: created!.id, status: 'revoked', path: null })
})

test('revoking a link of another project is a miss', async () => {
  const mine = await setup()
  const theirs = await setup()
  const created = await createInvite(database, theirs.actor, theirs.projectId, input)
  expect(await revokeInvite(database, mine.actor, mine.projectId, created!.id)).toBe(false)
  expect((await listInvites(database, theirs.actor, theirs.projectId))![0]!.status).toBe('active')
})

test('the list tells used up, expired and revoked links apart and drops those that stopped over 30 days ago', async () => {
  const { actor, projectId } = await setup()
  const make = async (changes: Partial<typeof projectInvite.$inferInsert>, ageDays = 1) => {
    const created = await createInvite(database, actor, projectId, input)
    await database.update(projectInvite).set({ createdAt: new Date(Date.now() - ageDays * DAY), ...changes }).where(eq(projectInvite.id, created!.id))
    return created!.id
  }
  const active = await make({})
  const used = await make({ uses: 1, lastUsedAt: new Date(Date.now() - 2 * DAY) })
  const expired = await make({ expiresAt: new Date(Date.now() - 2 * DAY) }, 9)
  const revoked = await make({ revokedAt: new Date(Date.now() - 2 * DAY) })
  await make({ expiresAt: new Date(Date.now() - 31 * DAY) }, 38)
  await make({ revokedAt: new Date(Date.now() - 31 * DAY) }, 40)
  await make({ uses: 1, lastUsedAt: new Date(Date.now() - 31 * DAY) }, 40)

  const listed = (await listInvites(database, actor, projectId))!
  expect(Object.fromEntries(listed.map(item => [item.id, item.status]))).toEqual({
    [active]: 'active', [used]: 'used', [expired]: 'expired', [revoked]: 'revoked'
  })
  expect(listed.filter(item => item.path).map(item => item.id)).toEqual([active])
})

test('an archived project takes no new or revoked links', async () => {
  const { actor, projectId } = await setup()
  const created = await createInvite(database, actor, projectId, input)
  await database.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId))
  await expect(createInvite(database, actor, projectId, input)).rejects.toBeInstanceOf(ArchivedProjectError)
  await expect(revokeInvite(database, actor, projectId, created!.id)).rejects.toBeInstanceOf(ArchivedProjectError)
})
