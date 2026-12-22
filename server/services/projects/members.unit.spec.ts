import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { LastOwnerError, removeMember, setMemberRole } from './members'
import { uniquePrefix } from '~~/test/helpers/prefix'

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

async function createUser() {
  const id = randomUUID()
  await database.insert(user).values({ id, name: 'Member', email: `member-${id}@example.com` })
  userIds.push(id)
  return id
}

async function createProjectWithOwners(count: number) {
  const owners = await Promise.all(Array.from({ length: count }, createUser))
  const [created] = await database.insert(project).values({ ownerId: owners[0]!, name: 'Members', prefix: uniquePrefix() }).returning()
  projectIds.push(created!.id)
  await database.insert(projectMember).values(owners.map(userId => ({ projectId: created!.id, userId, role: 'owner' as const })))
  return { projectId: created!.id, owners }
}

const rolesOf = (projectId: string) => database.select({ userId: projectMember.userId, role: projectMember.role })
  .from(projectMember).where(eq(projectMember.projectId, projectId))

test('a person is in a project at most once and only with a known role', async () => {
  const { projectId, owners } = await createProjectWithOwners(1)
  await expect(database.insert(projectMember).values({ projectId, userId: owners[0]!, role: 'member' }))
    .rejects.toMatchObject({ cause: { constraint: 'project_member_pk' } })
  const other = await createUser()
  await expect(database.insert(projectMember).values({ projectId, userId: other, role: 'admin' as 'owner' }))
    .rejects.toMatchObject({ cause: { constraint: 'project_member_role_valid' } })
})

test('refuses to demote or remove the last Owner', async () => {
  const { projectId, owners } = await createProjectWithOwners(1)
  await expect(setMemberRole(database, projectId, owners[0]!, 'member')).rejects.toBeInstanceOf(LastOwnerError)
  await expect(removeMember(database, projectId, owners[0]!)).rejects.toBeInstanceOf(LastOwnerError)
  expect(await rolesOf(projectId)).toEqual([{ userId: owners[0], role: 'owner' }])
})

test('lets an Owner go while another Owner stays, and ignores people who are not members', async () => {
  const { projectId, owners } = await createProjectWithOwners(2)
  expect(await removeMember(database, projectId, owners[1]!)).toBe(true)
  expect(await removeMember(database, projectId, owners[1]!)).toBe(false)
  expect(await rolesOf(projectId)).toEqual([{ userId: owners[0], role: 'owner' }])
})

test('two Owners demoting each other at the same time leave one Owner', async () => {
  const { projectId, owners } = await createProjectWithOwners(2)
  const results = await Promise.allSettled([
    setMemberRole(database, projectId, owners[0]!, 'viewer'),
    setMemberRole(database, projectId, owners[1]!, 'viewer')
  ])
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
  expect((await rolesOf(projectId)).filter(member => member.role === 'owner')).toHaveLength(1)
})
