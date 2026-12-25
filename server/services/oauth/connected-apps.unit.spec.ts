import { randomUUID } from 'node:crypto'

import { and, eq, inArray } from 'drizzle-orm'
import { beforeEach, expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { connectedApp } from '#server/database/schema/connected-app'
import { oauthClient } from '#server/database/schema/oauth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { listConsentProjects, lookupConnectedApp, saveConnectedApp } from './connected-apps'
import { database } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'

const [personId, otherId, ownId, viewedId, foreignId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()]
const [ownPrefix, viewedPrefix] = [uniquePrefix(), uniquePrefix()]
const clientId = `https://app.example/${randomUUID()}`
const own = { projectId: ownId, read: true, write: true }

beforeEach(async () => {
  await database.insert(user).values([personId, otherId].map(id => ({ id, name: 'Person', email: `${id}@example.com` })))
  await database.insert(oauthClient).values({ id: randomUUID(), clientId, redirectUris: ['https://app.example/callback'] })
  await database.insert(project).values([
    { id: ownId, name: 'Own', prefix: ownPrefix, ownerId: personId },
    { id: viewedId, name: 'Viewed', prefix: viewedPrefix, ownerId: otherId },
    { id: foreignId, name: 'Foreign', prefix: uniquePrefix(), ownerId: otherId }
  ])
  await database.insert(projectMember).values([
    { projectId: ownId, userId: personId, role: 'owner' },
    { projectId: viewedId, userId: personId, role: 'viewer' },
    { projectId: viewedId, userId: otherId, role: 'owner' },
    { projectId: foreignId, userId: otherId, role: 'owner' }
  ])
  return async () => {
    await database.delete(project).where(inArray(project.id, [ownId, viewedId, foreignId]))
    await database.delete(user).where(inArray(user.id, [personId, otherId]))
    await database.delete(oauthClient).where(eq(oauthClient.clientId, clientId))
  }
})

const granted = async () => (await lookupConnectedApp(database, personId, clientId))?.projects

test('connecting again replaces the choices of the same connection', async () => {
  expect(await saveConnectedApp(database, personId, clientId, [own])).toBe(true)
  const first = await lookupConnectedApp(database, personId, clientId)
  expect(first).toEqual({ id: expect.any(String), ownerId: personId, projects: [{ ...own, prefix: ownPrefix }] })

  expect(await saveConnectedApp(database, personId, clientId, [{ projectId: viewedId, read: true, write: false }])).toBe(true)
  expect(await lookupConnectedApp(database, personId, clientId)).toEqual({
    id: first!.id, ownerId: personId, projects: [{ projectId: viewedId, prefix: viewedPrefix, read: true, write: false }]
  })
})

test.each([
  ['write as a viewer', { projectId: viewedId, read: true, write: true }],
  ['a project the person is not in', { projectId: foreignId, read: true, write: false }]
])('%s is refused and changes nothing', async (_, choice) => {
  await saveConnectedApp(database, personId, clientId, [own])
  expect(await saveConnectedApp(database, personId, clientId, [{ ...own, write: false }, choice])).toBe(false)
  expect(await granted()).toEqual([{ ...own, prefix: ownPrefix }])
})

test('a refused first connection leaves no connection behind', async () => {
  expect(await saveConnectedApp(database, personId, clientId, [{ projectId: foreignId, read: true, write: false }])).toBe(false)
  expect(await lookupConnectedApp(database, personId, clientId)).toBeUndefined()
})

test('follows the role and membership of the person', async () => {
  await saveConnectedApp(database, personId, clientId, [own])
  const membership = and(eq(projectMember.projectId, ownId), eq(projectMember.userId, personId))
  await database.update(projectMember).set({ role: 'viewer' }).where(membership)
  expect(await granted()).toEqual([{ ...own, prefix: ownPrefix, write: false }])
  await database.delete(projectMember).where(membership)
  expect(await granted()).toEqual([])
})

test('a connection whose only project is deleted has no projects', async () => {
  await saveConnectedApp(database, personId, clientId, [own])
  await database.delete(project).where(eq(project.id, ownId))
  expect(await granted()).toEqual([])
})

test('does not give one person the connection of another', async () => {
  await saveConnectedApp(database, personId, clientId, [own])
  expect(await lookupConnectedApp(database, otherId, clientId)).toBeUndefined()
})

test('records when the app was last used', async () => {
  await saveConnectedApp(database, personId, clientId, [own])
  await granted()
  const [row] = await database.select().from(connectedApp).where(eq(connectedApp.userId, personId))
  expect(row!.lastUsedAt).toEqual(expect.any(Date))
})

test('offers the projects of the person with the current choices', async () => {
  const projects = [
    { projectId: ownId, prefix: ownPrefix, name: 'Own', role: 'owner', read: false, write: false },
    { projectId: viewedId, prefix: viewedPrefix, name: 'Viewed', role: 'viewer', read: false, write: false }
  ]
  expect(await listConsentProjects(database, personId, clientId)).toEqual(projects)
  await saveConnectedApp(database, personId, clientId, [own])
  expect(await listConsentProjects(database, personId, clientId)).toEqual([{ ...projects[0], read: true, write: true }, projects[1]])
})

test('offers an archived project only when the app already has it', async () => {
  const archive = () => database.update(project).set({ archivedAt: new Date() }).where(eq(project.id, ownId))
  await saveConnectedApp(database, personId, clientId, [own])
  await archive()
  expect((await listConsentProjects(database, personId, clientId)).map(({ name }) => name)).toEqual(['Own', 'Viewed'])
  await saveConnectedApp(database, personId, clientId, [{ projectId: viewedId, read: true, write: false }])
  expect((await listConsentProjects(database, personId, clientId)).map(({ name }) => name)).toEqual(['Viewed'])
})
