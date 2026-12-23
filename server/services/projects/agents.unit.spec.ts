import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq, inArray } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { account, user } from '#server/database/schema/auth'
import { domainEvent } from '#server/database/schema/domain-event'
import { personalAccessToken } from '#server/database/schema/personal-access-token'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import { lookupToken } from '#server/services/tokens/personal-access-tokens'
import type { ProjectMemberRole } from '#shared/constants/project'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { addAgent, listAgents, regenerateAgentToken, removeAgent, setAgentRole } from './agents'
import { ArchivedProjectError, setProjectArchived } from './archive-project'
import { addMember, listMembers, PersonNotFoundError, removeMemberAs, searchPeople, setMemberRoleAs } from './members'
import { listProjectTimeline } from './list-project-timeline'
import { ProjectForbiddenError } from './project-access'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl) throw new Error('CONFETTI_DATABASE_URL is required to run database tests')

const database = createDatabase(databaseUrl)
const userIds: string[] = []
const projectIds: string[] = []

afterAll(async () => {
  // Agents are kept after removal, so find them through the projects.
  const agents = await database.select({ userId: projectAgent.userId }).from(projectAgent).where(inArray(projectAgent.projectId, projectIds))
  await database.delete(projectAgent).where(inArray(projectAgent.projectId, projectIds))
  for (const id of projectIds) await database.delete(project).where(eq(project.id, id))
  for (const id of [...userIds, ...agents.map(agent => agent.userId)]) await database.delete(user).where(eq(user.id, id))
  await database.$client.end()
})

type Db = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute' | 'transaction'>

// Domain events cannot be deleted, so tests that write one run in a transaction that is rolled back.
class Rollback extends Error {}
async function rolledBack(test: (transaction: Db) => Promise<void>) {
  await database.transaction(async (transaction) => {
    await test(transaction as Db)
    throw new Rollback()
  }).catch((error) => {
    if (!(error instanceof Rollback)) throw error
  })
}

async function createUser(name = 'Owner', db: Db = database) {
  const id = randomUUID()
  await db.insert(user).values({ id, name, email: `agents-${id}@example.com` })
  userIds.push(id)
  return id
}

async function setup(role: ProjectMemberRole = 'owner', db: Db = database) {
  const actor = await createUser('Owner', db)
  const [created] = await db.insert(project).values({ ownerId: actor, name: 'Agents', prefix: uniquePrefix() }).returning()
  projectIds.push(created!.id)
  await db.insert(projectMember).values({ projectId: created!.id, userId: actor, role })
  return { actor, projectId: created!.id }
}

const insertEvent = (db: Db, actorId: string, projectId: string) => db.insert(domainEvent).values({
  type: 'project.created', version: 1, actorId, projectId, aggregateType: 'project', aggregateId: projectId, payload: { name: 'Agents', prefix: 'AGT' }
})

const expiresAt = async (secret: string) => {
  const found = (await lookupToken(database, secret))!
  const [row] = await database.select({ expiresAt: personalAccessToken.expiresAt }).from(personalAccessToken).where(eq(personalAccessToken.id, found.id))
  return row!.expiresAt
}
const tokenExpiry = async (secret: string) => (+(await expiresAt(secret)) - Date.now()) / 86_400_000

const tokenFor = (secret: string) => lookupToken(database, secret)

test('an Owner adds an agent that works through its own token, limited by its role', async () => {
  const { actor, projectId } = await setup()
  const added = (await addAgent(database, actor, projectId, { name: 'Claude', role: 'member' }))!
  expect(added.agent).toMatchObject({ name: 'Claude', role: 'member', addedBy: 'Owner' })

  const found = (await tokenFor(added.secret))!
  expect(found.ownerId).toBe(added.agent.userId)
  expect(found.projects).toEqual([expect.objectContaining({ projectId, read: true, write: true })])

  const viewer = (await addAgent(database, actor, projectId, { name: 'Reader', role: 'viewer' }))!
  expect((await tokenFor(viewer.secret))!.projects).toEqual([expect.objectContaining({ projectId, read: true, write: false })])
  expect((await listAgents(database, actor, projectId))!.map(agent => [agent.name, agent.role])).toEqual([['Claude', 'member'], ['Reader', 'viewer']])
})

test('the token lasts as long as the Owner chose, and regenerating can pick again', async () => {
  const { actor, projectId } = await setup()
  const days = (secret: string) => tokenExpiry(secret)
  const added = (await addAgent(database, actor, projectId, { name: 'Claude', role: 'member', expiresInDays: 30 }))!
  expect(await days(added.secret)).toBeCloseTo(30, 0)
  expect(Math.round((Date.parse(added.agent.tokenExpiresAt!) - Date.now()) / 86_400_000)).toBe(30)
  expect((await listAgents(database, actor, projectId))![0]!.tokenExpiresAt).toBe((await expiresAt(added.secret)).toISOString())

  const regenerated = (await regenerateAgentToken(database, actor, projectId, added.agent.userId, { expiresInDays: 90 })) as { secret: string }
  expect(await days(regenerated.secret)).toBeCloseTo(90, 0)
  const defaulted = (await addAgent(database, actor, projectId, { name: 'Default', role: 'viewer' }))!
  expect(await days(defaulted.secret)).toBeCloseTo(365, 0)
  await expect(addAgent(database, actor, projectId, { name: 'Odd', role: 'viewer', expiresInDays: 7 as 30 })).rejects.toThrow()
})

test('an agent can never be an Owner and cannot sign in', async () => {
  const { actor, projectId } = await setup()
  await expect(addAgent(database, actor, projectId, { name: 'Boss', role: 'owner' as 'member' })).rejects.toThrow()
  const { agent } = (await addAgent(database, actor, projectId, { name: 'Claude', role: 'member' }))!
  await expect(setAgentRole(database, actor, projectId, agent.userId, 'owner' as 'member')).rejects.toThrow()
  const [member] = await database.select({ role: projectMember.role }).from(projectMember).where(eq(projectMember.userId, agent.userId))
  expect(member!.role).toBe('member')
  expect(await database.select().from(account).where(eq(account.userId, agent.userId))).toEqual([])
  const [row] = await database.select({ email: user.email }).from(user).where(eq(user.id, agent.userId))
  expect(row!.email).toMatch(/@agents\.invalid$/)
})

test('changes the role of an agent', async () => {
  const { actor, projectId } = await setup()
  const { agent, secret } = (await addAgent(database, actor, projectId, { name: 'Claude', role: 'member' }))!
  expect(await setAgentRole(database, actor, projectId, agent.userId, 'viewer')).toBe(true)
  expect((await tokenFor(secret))!.projects[0]).toMatchObject({ read: true, write: false })
})

test('only an Owner manages agents', async () => {
  const { actor, projectId } = await setup()
  const member = await createUser('Member')
  await database.insert(projectMember).values({ projectId, userId: member, role: 'member' })
  const { agent } = (await addAgent(database, actor, projectId, { name: 'Claude', role: 'member' }))!

  await expect(addAgent(database, member, projectId, { name: 'Nope', role: 'viewer' })).rejects.toBeInstanceOf(ProjectForbiddenError)
  await expect(listAgents(database, member, projectId)).rejects.toBeInstanceOf(ProjectForbiddenError)
  await expect(removeAgent(database, member, projectId, agent.userId)).rejects.toBeInstanceOf(ProjectForbiddenError)
  const stranger = await createUser('Stranger')
  expect(await addAgent(database, stranger, projectId, { name: 'Nope', role: 'viewer' })).toBeUndefined()
  expect(await listAgents(database, actor, projectId)).toHaveLength(1)
})

test('does not touch an agent of another project', async () => {
  const { actor, projectId } = await setup()
  const other = await setup()
  const { agent } = (await addAgent(database, other.actor, other.projectId, { name: 'Theirs', role: 'member' }))!
  expect(await removeAgent(database, actor, projectId, agent.userId)).toBe(false)
  expect(await setAgentRole(database, actor, projectId, agent.userId, 'viewer')).toBe(false)
  expect(await regenerateAgentToken(database, actor, projectId, agent.userId)).toBe(false)
  expect(await listAgents(database, other.actor, other.projectId)).toHaveLength(1)
})

test('regenerating replaces the token at once', async () => {
  const { actor, projectId } = await setup()
  const added = (await addAgent(database, actor, projectId, { name: 'Claude', role: 'member' }))!
  const regenerated = (await regenerateAgentToken(database, actor, projectId, added.agent.userId)) as { secret: string }
  expect(regenerated.secret).not.toBe(added.secret)
  expect(await tokenFor(added.secret)).toBeUndefined()
  expect((await tokenFor(regenerated.secret))!.ownerId).toBe(added.agent.userId)
})

test('removing an agent ends its access with the next request and keeps its history mark', () => rolledBack(async (db) => {
  const { actor, projectId } = await setup('owner', db)
  const { agent, secret } = (await addAgent(db, actor, projectId, { name: 'Claude', role: 'member' }))!
  await insertEvent(db, agent.userId, projectId)
  const mark = async () => (await listProjectTimeline(db, projectId, actor, { limit: 10 }))!.events.map(event => event.actor)

  expect(await mark()).toEqual([expect.objectContaining({ id: agent.userId, name: 'Claude', agent: true })])
  expect(await removeAgent(db, actor, projectId, agent.userId)).toBe(true)

  // The token still exists as a row, but no longer reaches the project.
  expect((await lookupToken(db, secret))?.projects ?? []).toEqual([])
  const [token] = await db.select({ revokedAt: personalAccessToken.revokedAt }).from(personalAccessToken).where(eq(personalAccessToken.ownerId, agent.userId))
  expect(token!.revokedAt).not.toBeNull()
  expect(await listAgents(db, actor, projectId)).toEqual([])
  expect(await removeAgent(db, actor, projectId, agent.userId)).toBe(false)
  expect(await mark()).toEqual([expect.objectContaining({ id: agent.userId, name: 'Claude', agent: true })])
}))

test('people are not marked as agents in the history', () => rolledBack(async (db) => {
  const { actor, projectId } = await setup('owner', db)
  await insertEvent(db, actor, projectId)
  const events = (await listProjectTimeline(db, projectId, actor, { limit: 10 }))!.events
  expect(events[0]!.actor.agent).toBe(false)
}))

test('agents stay out of the people pages and cannot be reached through them', async () => {
  const { actor, projectId } = await setup()
  const { agent } = (await addAgent(database, actor, projectId, { name: 'Zed Agent', role: 'member' }))!
  const owner2 = await createUser('Zed Person')
  await database.insert(projectMember).values({ projectId, userId: owner2, role: 'member' })

  expect((await listMembers(database, actor, projectId))!.map(member => member.userId)).not.toContain(agent.userId)
  // Another project of the same Owner finds people, but never an agent, even by its exact email address.
  const other = await setup()
  const [row] = await database.select({ email: user.email }).from(user).where(eq(user.id, agent.userId))
  expect(await searchPeople(database, other.actor, other.projectId, row!.email)).toEqual([])
  await expect(addMember(database, other.actor, other.projectId, agent.userId, 'member')).rejects.toBeInstanceOf(PersonNotFoundError)
  expect(await setMemberRoleAs(database, actor, projectId, agent.userId, 'owner')).toBe(false)
  expect(await removeMemberAs(database, actor, projectId, agent.userId)).toBe(false)
  expect((await listAgents(database, actor, projectId))![0]).toMatchObject({ userId: agent.userId, role: 'member' })
})

test('refuses changes on an archived project', () => rolledBack(async (db) => {
  const { actor, projectId } = await setup('owner', db)
  const { agent } = (await addAgent(db, actor, projectId, { name: 'Claude', role: 'member' }))!
  await setProjectArchived(db, actor, projectId, true)
  await expect(addAgent(db, actor, projectId, { name: 'More', role: 'member' })).rejects.toBeInstanceOf(ArchivedProjectError)
  await expect(removeAgent(db, actor, projectId, agent.userId)).rejects.toBeInstanceOf(ArchivedProjectError)
}))
