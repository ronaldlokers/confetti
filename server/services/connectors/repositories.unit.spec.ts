import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { connectors, type Connector } from '#connectors'
import { user } from '#server/database/schema/auth'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { connectorPage, runConnectorAction, type ConnectorContext } from '#server/services/connectors/connectors'
import { disconnectRepository, listRepositories } from '#server/services/connectors/repositories'
import { readSecrets } from '#server/services/connectors/secrets'
import { synced } from '#server/services/connectors/sync'
import { ArchivedProjectError } from '#server/services/projects/archive-project'
import { ProjectForbiddenError } from '#server/services/projects/project-access'
import type { ConnectorRepository, ConnectorRepositoryChanges } from '#shared/contracts/connectors'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'

const action = vi.fn<Connector['action']>()
let seen: ConnectorRepository[] = []

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  connectors.length = 0
  for (const id of ['acme', 'other']) {
    connectors.push({
      id, name: id, icon: 'i-tabler-plug', scopes: ['admin', 'project'], pullRequestExample: 'https://acme.test/1', action,
      page: async ({ repositories }) => {
        seen = repositories
        return { children: [] }
      },
      callback: async () => ({}),
      webhook: async () => ({ status: 200 }),
      pullRequest: async () => ({}),
      refresh: async () => ({}),
      sync: async () => ({})
    })
  }
})
afterEach(() => {
  connectors.length = 0
  vi.restoreAllMocks()
})

async function seed(database: DatabaseTransaction) {
  const [ada, bo] = [{ id: randomUUID(), name: 'Ada' }, { id: randomUUID(), name: 'Bo' }]
  await database.insert(user).values([ada, bo].map(person => ({ ...person, email: `${person.id}@example.com` })))
  const projects = await database.insert(project).values(['One', 'Two'].map(name => ({ name, ownerId: ada.id, prefix: uniquePrefix() }))).returning()
  const [one, two] = projects.map(({ id, name, prefix: key }) => ({ id, name, key }))
  await database.insert(projectMember).values([one!, two!].map(({ id }) => ({ projectId: id, userId: ada.id, role: 'owner' as const })))
  return { ada, bo, one: one!, two: two! }
}

type Person = ConnectorContext['user']
const context = (person: Person, inProject: ConnectorContext['project']): ConnectorContext => ({
  scope: inProject ? 'project' : 'admin', locale: 'en', publicUrl: 'https://confetti.test', canEdit: true, project: inProject, user: person
})
const change = (database: DatabaseTransaction, person: Person, inProject: ConnectorContext['project'], repositories: ConnectorRepositoryChanges, connector = 'acme') => {
  action.mockResolvedValueOnce({ secrets: { note: 'saved' }, repositories })
  // Connecting starts a backfill, which must end before the test's transaction does.
  return runConnectorAction(database, connector, context(person, inProject), { action: 'change', params: {}, values: {}, state: '' }).finally(synced)
}
const repository = (id: string, name = `example/${id}`) => ({ id, name, url: `https://acme.test/${id}` })
const names = async (database: DatabaseTransaction, person: Person, projectId: string) => (await listRepositories(database, person.id, projectId))!.map(({ name }) => name)

test('connects repositories to a project, by name, for the connector and the members to see', () => inRollbackTransaction(async (database) => {
  const { ada, bo, one, two } = await seed(database)
  expect(await change(database, ada, one, { connect: [repository('b'), repository('a')] })).toEqual({})
  await change(database, ada, two, { connect: [repository('a')] })
  await change(database, ada, one, { connect: [repository('c')] }, 'other')

  await connectorPage(database, 'acme', context(ada, one))
  expect(seen).toEqual(['a', 'b'].map(id => ({ ...repository(id), connectedAt: expect.any(String), connectedBy: 'Ada', syncedAt: expect.any(String), syncFailed: false })))
  await connectorPage(database, 'acme', context(ada, null))
  expect(seen).toEqual([])

  expect(await names(database, ada, one.id)).toEqual(['example/a', 'example/b', 'example/c'])
  expect(await listRepositories(database, bo.id, one.id)).toBeUndefined()
}))

test('disconnecting keeps the row, and connecting again brings the same one back', () => inRollbackTransaction(async (database) => {
  const { ada, bo, one, two } = await seed(database)
  await change(database, ada, one, { connect: [repository('a'), repository('b')] })
  await change(database, ada, two, { connect: [repository('a')] })
  const rows = () => database.select().from(connectedRepository).where(eq(connectedRepository.projectId, one.id)).orderBy(connectedRepository.externalId)
  const [before, untouched] = await rows()

  await change(database, ada, one, { disconnect: ['a'] })
  expect((await rows())[0]).toEqual({ ...before, disconnectedAt: expect.any(Date) })
  expect(await names(database, ada, one.id)).toEqual(['example/b'])
  expect(await names(database, ada, two.id)).toEqual(['example/a'])

  await change(database, bo, one, { connect: [repository('a', 'example/renamed'), repository('b')] })
  const [again, same] = await rows()
  expect(again).toMatchObject({ id: before!.id, name: 'example/renamed', connectedById: bo.id, disconnectedAt: null })
  expect(again!.syncedAt!.getTime()).toBeGreaterThan(before!.syncedAt!.getTime())
  // One that was connected all along keeps who connected it.
  expect(same).toEqual(untouched)
}))

test('from the admin page only everything of the connector can be disconnected, in every project', () => inRollbackTransaction(async (database) => {
  const { ada, one, two } = await seed(database)
  for (const target of [one, two]) await change(database, ada, target, { connect: [repository('a')] })
  await change(database, ada, one, { connect: [repository('c')] }, 'other')

  await expect(change(database, ada, null, { disconnect: ['a'] })).rejects.toThrow('in a project')
  await expect(change(database, ada, null, { connect: [repository('a')], disconnect: 'all' })).rejects.toThrow('in a project')
  expect(await names(database, ada, one.id)).toEqual(['example/a', 'example/c'])

  await change(database, ada, null, { disconnect: 'all' })
  expect(await names(database, ada, one.id)).toEqual(['example/c'])
  expect(await names(database, ada, two.id)).toEqual([])
}))

test('saves the secrets and the repositories together or not at all', () => inRollbackTransaction(async (database) => {
  const { ada } = await seed(database)
  await expect(change(database, ada, null, { disconnect: ['a'] })).rejects.toThrow()
  expect(await readSecrets(database, 'acme')).toEqual({})
}))

test('only an owner disconnects one, in a project that is not archived', () => inRollbackTransaction(async (database) => {
  const { ada, bo, one, two } = await seed(database)
  await change(database, ada, one, { connect: [repository('a')] })
  const [{ id } = { id: '' }] = (await listRepositories(database, ada.id, one.id))!

  expect(await disconnectRepository(database, bo.id, one.id, id)).toBe(false)
  expect(await disconnectRepository(database, ada.id, two.id, id)).toBe(false)
  await database.insert(projectMember).values({ projectId: one.id, userId: bo.id, role: 'member' })
  await expect(disconnectRepository(database, bo.id, one.id, id)).rejects.toThrow(ProjectForbiddenError)
  await database.update(project).set({ archivedAt: new Date() }).where(eq(project.id, one.id))
  await expect(disconnectRepository(database, ada.id, one.id, id)).rejects.toThrow(ArchivedProjectError)
  expect(await names(database, bo, one.id)).toEqual(['example/a'])

  await database.update(project).set({ archivedAt: null }).where(eq(project.id, one.id))
  expect(await disconnectRepository(database, ada.id, one.id, id)).toBe(true)
  expect(await names(database, ada, one.id)).toEqual([])
  expect(await disconnectRepository(database, ada.id, one.id, id)).toBe(false)
}))
