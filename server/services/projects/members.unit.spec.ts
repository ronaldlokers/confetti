import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { ProjectForbiddenError } from './project-access'
import { addMember, AlreadyMemberError, LastOwnerError, listMembers, PersonNotFoundError, removeMember, removeMemberAs, searchPeople, setMemberRole, setMemberRoleAs } from './members'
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

async function addTo(projectId: string, role: 'owner' | 'member' | 'viewer') {
  const userId = await createUser()
  await database.insert(projectMember).values({ projectId, userId, role })
  return userId
}

test('lists Owners first and shows email addresses only to an Owner', async () => {
  const { projectId, owners } = await createProjectWithOwners(1)
  const viewer = await addTo(projectId, 'viewer')
  const asOwner = await listMembers(database, owners[0]!, projectId)
  expect(asOwner?.map(member => [member.userId, member.role, member.you])).toEqual([[owners[0], 'owner', true], [viewer, 'viewer', false]])
  expect(asOwner?.every(member => member.email?.endsWith('@example.com'))).toBe(true)
  const asViewer = await listMembers(database, viewer, projectId)
  expect(asViewer).toHaveLength(2)
  expect(asViewer?.map(member => member.email)).toEqual([null, null])
  expect(await listMembers(database, await createUser(), projectId)).toBeUndefined()
})

test('only an Owner adds a person, once, and the person has access right away', async () => {
  const { projectId, owners } = await createProjectWithOwners(1)
  const member = await addTo(projectId, 'member')
  const person = await createUser()
  await expect(addMember(database, member, projectId, person, 'viewer')).rejects.toBeInstanceOf(ProjectForbiddenError)
  expect(await addMember(database, await createUser(), projectId, person, 'viewer')).toBeUndefined()
  await expect(addMember(database, owners[0]!, projectId, 'missing', 'viewer')).rejects.toBeInstanceOf(PersonNotFoundError)
  expect(await addMember(database, owners[0]!, projectId, person, 'viewer')).toBe(true)
  await expect(addMember(database, owners[0]!, projectId, person, 'owner')).rejects.toBeInstanceOf(AlreadyMemberError)
  expect((await rolesOf(projectId)).find(row => row.userId === person)?.role).toBe('viewer')
})

test('only an Owner changes roles, anyone may leave, and the last Owner stays', async () => {
  const { projectId, owners } = await createProjectWithOwners(1)
  const member = await addTo(projectId, 'member')
  await expect(setMemberRoleAs(database, member, projectId, member, 'owner')).rejects.toBeInstanceOf(ProjectForbiddenError)
  await expect(removeMemberAs(database, member, projectId, owners[0]!)).rejects.toBeInstanceOf(ProjectForbiddenError)
  await expect(setMemberRoleAs(database, owners[0]!, projectId, owners[0]!, 'member')).rejects.toBeInstanceOf(LastOwnerError)
  await expect(removeMemberAs(database, owners[0]!, projectId, owners[0]!)).rejects.toBeInstanceOf(LastOwnerError)
  expect(await setMemberRoleAs(database, owners[0]!, projectId, member, 'owner')).toBe(true)
  expect(await removeMemberAs(database, member, projectId, member)).toBe(true)
  expect(await removeMemberAs(database, owners[0]!, projectId, member)).toBe(false)
  expect(await removeMemberAs(database, member, projectId, member)).toBeUndefined()
})

test('finds people by part of a name or email address only when they share a project, strangers by their full email address', async () => {
  const { projectId, owners } = await createProjectWithOwners(1)
  const tag = randomUUID().slice(0, 8)
  const [colleague, stranger] = await Promise.all(['Colleague', 'Stranger'].map(async (name) => {
    const id = randomUUID()
    await database.insert(user).values({ id, name: `${name} ${tag}`, email: `${name.toLowerCase()}-${tag}@example.com` })
    userIds.push(id)
    return { id, email: `${name.toLowerCase()}-${tag}@example.com` }
  }))
  const [shared] = await database.insert(project).values({ ownerId: owners[0]!, name: 'Garden club', prefix: uniquePrefix() }).returning()
  projectIds.push(shared!.id)
  await database.insert(projectMember).values([{ projectId: shared!.id, userId: owners[0]!, role: 'owner' }, { projectId: shared!.id, userId: colleague!.id, role: 'member' }])

  expect(await searchPeople(database, owners[0]!, projectId, tag)).toEqual([{ userId: colleague!.id, name: `Colleague ${tag}`, email: colleague!.email, sharedProject: 'Garden club' }])
  expect(await searchPeople(database, owners[0]!, projectId, stranger!.email.toUpperCase())).toEqual([{ userId: stranger!.id, name: `Stranger ${tag}`, email: stranger!.email, sharedProject: null }])
  expect(await searchPeople(database, owners[0]!, projectId, `stranger-${tag.slice(0, 4)}`)).toEqual([])
  await addMember(database, owners[0]!, projectId, colleague!.id, 'member')
  expect(await searchPeople(database, owners[0]!, projectId, tag)).toEqual([])
  await expect(searchPeople(database, colleague!.id, projectId, tag)).rejects.toBeInstanceOf(ProjectForbiddenError)
  expect(await searchPeople(database, stranger!.id, projectId, tag)).toBeUndefined()
})
