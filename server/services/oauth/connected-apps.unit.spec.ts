import { randomUUID } from 'node:crypto'

import { and, eq, inArray } from 'drizzle-orm'
import { beforeEach, expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { connectedApp } from '#server/database/schema/connected-app'
import { oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken } from '#server/database/schema/oauth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { listConnectedApps, listConsentProjects, lookupConnectedApp, revokeConnectedApp, saveConnectedApp } from './connected-apps'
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

const now = () => Math.floor(Date.now() / 1000)
const granted = async () => (await lookupConnectedApp(database, personId, clientId, now()))?.projects

test('connecting again replaces the choices of the same connection', async () => {
  expect(await saveConnectedApp(database, personId, clientId, [own])).toBe(true)
  const first = await lookupConnectedApp(database, personId, clientId, now())
  expect(first).toEqual({ id: expect.any(String), kind: 'app', ownerId: personId, canCreateProjects: false, projects: [{ ...own, prefix: ownPrefix }] })

  expect(await saveConnectedApp(database, personId, clientId, [{ projectId: viewedId, read: true, write: false }])).toBe(true)
  expect(await lookupConnectedApp(database, personId, clientId, now())).toEqual({
    id: first!.id, kind: 'app', ownerId: personId, canCreateProjects: false, projects: [{ projectId: viewedId, prefix: viewedPrefix, read: true, write: false }]
  })
})

test('may create projects without having one yet, until the person connects it without that', async () => {
  const lookup = () => lookupConnectedApp(database, personId, clientId, now())
  expect(await saveConnectedApp(database, personId, clientId, [], true)).toBe(true)
  expect(await lookup()).toMatchObject({ canCreateProjects: true, projects: [] })
  expect(await saveConnectedApp(database, personId, clientId, [own], false)).toBe(true)
  expect(await lookup()).toMatchObject({ canCreateProjects: false, projects: [own] })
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
  expect(await lookupConnectedApp(database, personId, clientId, now())).toBeUndefined()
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
  expect(await lookupConnectedApp(database, otherId, clientId, now())).toBeUndefined()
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

/** What the sign-in library stores when it gives an app its tokens. */
async function issueGrants(userId: string) {
  const refreshId = randomUUID()
  const grant = { userId, clientId, scopes: ['mcp'] }
  await database.insert(oauthRefreshToken).values({ ...grant, id: refreshId, token: refreshId })
  await database.insert(oauthAccessToken).values({ ...grant, id: randomUUID() })
  await database.insert(oauthConsent).values({ ...grant, id: randomUUID() })
}
const countGrants = async (userId: string) => Promise.all([oauthRefreshToken, oauthAccessToken, oauthConsent]
  .map(table => database.$count(table, and(eq(table.userId, userId), eq(table.clientId, clientId)))))
const connections = (userId: string) => listConnectedApps(database, userId)

test('lists the apps of the person with what each can do now', async () => {
  await saveConnectedApp(database, personId, clientId, [own, { projectId: viewedId, read: true, write: false }])
  await saveConnectedApp(database, otherId, clientId, [{ projectId: foreignId, read: true, write: false }])
  const project = { ...own, prefix: ownPrefix, name: 'Own', role: 'owner', access: { read: true, write: true } }
  const viewed = { projectId: viewedId, prefix: viewedPrefix, name: 'Viewed', role: 'viewer', read: true, write: false, access: { read: true, write: false } }
  const app = { id: expect.any(String), name: 'app.example', host: 'app.example', createdAt: expect.any(Date), lastUsedAt: null, canCreateProjects: false }
  expect(await connections(personId)).toEqual([{ ...app, projects: [project, viewed] }])

  await database.update(oauthClient).set({ name: 'Party Planner' }).where(eq(oauthClient.clientId, clientId))
  await database.update(projectMember).set({ role: 'viewer' }).where(and(eq(projectMember.projectId, ownId), eq(projectMember.userId, personId)))
  await database.delete(projectMember).where(and(eq(projectMember.projectId, viewedId), eq(projectMember.userId, personId)))
  expect(await connections(personId)).toEqual([{
    ...app,
    name: 'Party Planner',
    projects: [
      { ...project, role: 'viewer', access: { read: true, write: false } },
      { ...viewed, name: null, role: null, access: { read: false, write: false } }
    ]
  }])
})

test('revoking takes the tokens back, from this person only', async () => {
  await saveConnectedApp(database, personId, clientId, [own])
  await saveConnectedApp(database, otherId, clientId, [{ projectId: foreignId, read: true, write: false }])
  await issueGrants(personId)
  await issueGrants(otherId)
  const [app] = await connections(personId)

  expect(await revokeConnectedApp(database, otherId, app!.id)).toBe(false)
  expect(await countGrants(personId)).toEqual([1, 1, 1])

  expect(await revokeConnectedApp(database, personId, app!.id)).toBe(true)
  expect(await connections(personId)).toEqual([])
  expect(await granted()).toBeUndefined()
  expect(await countGrants(personId)).toEqual([0, 0, 0])
  expect(await connections(otherId)).toHaveLength(1)
  expect(await countGrants(otherId)).toEqual([1, 1, 1])
  expect(await revokeConnectedApp(database, personId, app!.id)).toBe(false)
})

test('a new connection does not bring earlier tokens back', async () => {
  await issueGrants(personId)
  await saveConnectedApp(database, personId, clientId, [own])
  expect(await countGrants(personId)).toEqual([0, 0, 0])
  expect(await lookupConnectedApp(database, personId, clientId, now() - 60)).toBeUndefined()

  // Changing the choices of a connection leaves its tokens alone.
  await issueGrants(personId)
  await saveConnectedApp(database, personId, clientId, [{ ...own, write: false }])
  expect(await countGrants(personId)).toEqual([1, 1, 1])
})
