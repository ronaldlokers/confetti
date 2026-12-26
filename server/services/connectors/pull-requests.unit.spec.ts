import { randomUUID } from 'node:crypto'

import { and, asc, eq, isNotNull } from 'drizzle-orm'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { connectors, type Connector } from '#connectors'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { connectorDelivery } from '#server/database/schema/connector-delivery'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { cardPullRequest, pullRequest } from '#server/database/schema/pull-request'
import { addMember, PersonNotFoundError } from '#server/services/projects/members'
import { listUsers, setAdmin } from '#server/services/admin/administrators'
import { createDefaultSections } from '#server/services/projects/sections'
import { listCardEvents } from '#server/services/cards/list-card-events'
import { runConnectorWebhook } from '#server/services/connectors/connectors'
import { linkPullRequest, listCardPullRequests, unlinkPullRequest } from '#server/services/connectors/card-pull-requests'
import { namedCards } from '#server/services/connectors/pull-requests'
import type { ConnectorPullRequest, ConnectorWebhookResult } from '#shared/contracts/connectors'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'

/** What the connectors answer about an address that a person pastes. */
const pasted = vi.fn<Connector['pullRequest']>()

beforeEach(() => {
  pasted.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  connectors.length = 0
  for (const id of ['acme', 'other']) {
    const nothing = async () => ({})
    connectors.push({
      id, name: id === 'acme' ? 'Acme' : 'Other', icon: 'i-tabler-plug', scopes: ['admin', 'project'], pullRequestExample: 'https://acme.test/repo/12', page: nothing, action: nothing, callback: nothing,
      webhook: async ({ body }) => JSON.parse(body),
      pullRequest: async request => pasted(request)
    })
  }
})
afterEach(() => {
  connectors.length = 0
  vi.restoreAllMocks()
})

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString()

/** Two projects of Ada with cards 1 to 3, and the repository `repo` connected to the first. */
async function seed(database: DatabaseTransaction) {
  const ada = randomUUID()
  await database.insert(user).values({ id: ada, name: 'Ada', email: `${ada}@example.com` })
  const projects = await database.insert(project).values(['One', 'Two'].map(name => ({ name, ownerId: ada, prefix: uniquePrefix() }))).returning()
  const [one, two] = projects.map(({ id, prefix }) => ({ id, prefix }))
  for (const { id } of [one!, two!]) {
    await database.insert(projectMember).values({ projectId: id, userId: ada, role: 'owner' })
    await createDefaultSections(database, id)
    await database.insert(card).values([
      { projectId: id, number: 1, rank: 1, title: 'Issue' },
      { projectId: id, number: 2, rank: 2, title: 'Epic', type: 'epic' },
      { projectId: id, number: 3, rank: 3, title: 'Other issue' }
    ])
  }
  await connect(database, one!.id)
  return { ada, one: one!, two: two! }
}

const connect = (database: DatabaseTransaction, projectId: string, externalId = 'repo', connectorId = 'acme') =>
  database.insert(connectedRepository).values({ connectorId, projectId, externalId, name: `example/${externalId}`, url: `https://acme.test/${externalId}` })

const base: ConnectorPullRequest = {
  repositoryId: 'repo', id: 'pr-1', number: 7, url: 'https://acme.test/repo/7', title: 'A change', description: '', branch: 'work',
  state: 'open', fork: false, updatedAt: at(1)
}
const send = (database: DatabaseTransaction, answer: Partial<ConnectorWebhookResult>, connector = 'acme') =>
  runConnectorWebhook(database, connector, {}, JSON.stringify({ status: 202, ...answer }))
const report = (database: DatabaseTransaction, changes: Partial<ConnectorPullRequest>) => send(database, { pullRequest: { ...base, ...changes } })

const links = (database: DatabaseTransaction, projectId: string) => database.select({ number: card.number, drives: cardPullRequest.drives }).from(cardPullRequest)
  .innerJoin(card, eq(card.id, cardPullRequest.cardId)).where(eq(card.projectId, projectId)).orderBy(asc(card.number))
/** The pull request lines of a card, oldest first. Events of one transaction share their time, so the actions of one card come from the payload. */
const lines = async (database: DatabaseTransaction, projectId: string) => (await database.select({ payload: domainEvent.payload }).from(domainEvent)
  .where(and(eq(domainEvent.projectId, projectId), eq(domainEvent.type, 'card.pull_request.changed'))))
  .map(({ payload }) => `${String(payload.key).split('-')[1]} ${payload.action}`).sort()

test.each<[string, Partial<ConnectorPullRequest>, [number, boolean][]]>([
  ['a key in the title or the branch', { title: 'CF-1: tidy up (CF-2)', branch: 'feat/cf-3_tidy' }, [[1, true], [2, true], [3, true]]],
  ['a closing word in the description', { description: 'Closes CF-1, fixed: cf-2\nResolves  CF-3 and CF-4' }, [[1, true], [2, true], [3, true], [4, false]]],
  ['a key that is named twice', { description: 'See CF-1. Fixes CF-1. CF-1!' }, [[1, true]]],
  ['a longer word, another prefix, or no card number', { title: 'XCF-1 CF-12a CF-0 CF-01 CFX-3 CF- 4 unfixes DF-5' }, []],
  ['a word that only ends like a closing one', { description: 'It unfixes CF-1' }, [[1, false]]],
  ['a hidden comment', { description: '<!-- Closes CF-1 --> Closes CF-2 <!-- Closes CF-3' }, [[2, true]]],
  ['a fork', { fork: true, title: 'CF-1', description: 'Closes CF-2' }, [[1, false], [2, false]]]
])('finds the cards of %s', (_, changes, expected) => {
  expect([...namedCards('CF', { ...base, ...changes })].sort(([a], [b]) => a - b)).toEqual(expected)
})

test('links at most 50 cards, first those the pull request drives', () => {
  const description = Array.from({ length: 80 }, (_, index) => `CF-${index + 1}`).join(' ')
  const found = namedCards('CF', { ...base, title: 'CF-99', description })
  expect(found.size).toBe(50)
  expect(found.get(99)).toBe(true)
})

test('links the cards that exist in the projects that use the repository', () => inRollbackTransaction(async (database) => {
  const { one, two } = await seed(database)
  await report(database, { title: `${one.prefix}-1 ${two.prefix}-1 ${one.prefix}-99`, description: `See ${one.prefix}-2` })
  expect(await links(database, one.id)).toEqual([{ number: 1, drives: true }, { number: 2, drives: false }])
  // The other project is not connected to this repository.
  expect(await links(database, two.id)).toEqual([])
  expect(await database.select().from(pullRequest)).toEqual([expect.objectContaining({ externalId: 'pr-1', number: 7, state: 'open', branch: 'work', updatedAt: new Date(at(1)) })])

  await connect(database, two.id)
  await report(database, { title: `${one.prefix}-1 ${two.prefix}-1`, description: `See ${one.prefix}-2` })
  expect(await links(database, two.id)).toEqual([{ number: 1, drives: true }])
  expect(await lines(database, one.id)).toEqual(['1 linked', '2 linked'])
  expect(await lines(database, two.id)).toEqual(['1 linked'])
}))

test('another connector, a disconnected repository and an archived project change nothing', () => inRollbackTransaction(async (database) => {
  const { one } = await seed(database)
  const title = `${one.prefix}-1`
  await send(database, { pullRequest: { ...base, title } }, 'other')
  await database.update(project).set({ archivedAt: new Date() }).where(eq(project.id, one.id))
  await report(database, { title })
  await database.update(project).set({ archivedAt: null }).where(eq(project.id, one.id))
  await database.update(connectedRepository).set({ disconnectedAt: new Date() })
  await report(database, { title })
  expect(await database.select().from(pullRequest)).toEqual([])

  await database.update(connectedRepository).set({ disconnectedAt: null })
  await report(database, { title })
  expect(await links(database, one.id)).toEqual([{ number: 1, drives: true }])
}))

test('unlinks a card once its key is gone, and only changes whether it drives when the key moved', () => inRollbackTransaction(async (database) => {
  const { one } = await seed(database)
  await report(database, { title: `${one.prefix}-1 ${one.prefix}-3` })
  await report(database, { description: `See ${one.prefix}-3`, updatedAt: at(2) })
  expect(await links(database, one.id)).toEqual([{ number: 3, drives: false }])
  expect(await lines(database, one.id)).toEqual(['1 linked', '1 unlinked', '3 linked'])
}))

test('an archived card is not linked, and keeps the link it has', () => inRollbackTransaction(async (database) => {
  const { one } = await seed(database)
  const archive = (number: number) => database.update(card).set({ archivedAt: new Date() }).where(and(eq(card.projectId, one.id), eq(card.number, number)))
  await archive(3)
  await report(database, { title: `${one.prefix}-1 ${one.prefix}-3` })
  expect(await links(database, one.id)).toEqual([{ number: 1, drives: true }])

  await archive(1)
  await report(database, { state: 'merged', updatedAt: at(2) })
  expect(await links(database, one.id)).toEqual([{ number: 1, drives: true }])
  expect(await lines(database, one.id)).toEqual(['1 linked'])
}))

test.each<[ConnectorPullRequest['state'], ConnectorPullRequest['state'], string[]]>([
  ['draft', 'open', ['opened']],
  ['closed', 'open', ['opened']],
  ['closed', 'draft', ['opened']],
  ['open', 'draft', []],
  ['open', 'open', []],
  ['open', 'merged', ['merged']],
  ['draft', 'closed', ['closed']]
])('from %s to %s the timeline adds %j', (before, now, added) => inRollbackTransaction(async (database) => {
  const { one } = await seed(database)
  const title = `${one.prefix}-1`
  await report(database, { title, state: before })
  // A new link is one line, whatever the state.
  expect(await lines(database, one.id)).toEqual(['1 linked'])
  await report(database, { title, state: now, updatedAt: at(2) })
  expect(await lines(database, one.id)).toEqual(['linked', ...added].map(action => `1 ${action}`).sort())
  expect((await database.select({ state: pullRequest.state }).from(pullRequest))[0]).toEqual({ state: now })
}))

test('ignores an update that is older than the stored one, also when no card was linked', () => inRollbackTransaction(async (database) => {
  const { one } = await seed(database)
  await report(database, { state: 'closed', updatedAt: at(5) })
  await report(database, { title: `${one.prefix}-1`, updatedAt: at(4) })
  expect(await links(database, one.id)).toEqual([])
  expect((await database.select({ state: pullRequest.state }).from(pullRequest))[0]).toEqual({ state: 'closed' })
  // Two changes in one second have the same time.
  await report(database, { title: `${one.prefix}-1`, updatedAt: at(5) })
  expect(await links(database, one.id)).toHaveLength(1)
}))

test('handles a delivery once per connector, and again when it failed', () => inRollbackTransaction(async (database) => {
  const { one } = await seed(database)
  const first = { delivery: 'd-1', pullRequest: { ...base, title: `${one.prefix}-1` } }
  await send(database, { ...first, pullRequest: base }, 'other')

  const insert = vi.spyOn(await import('#server/services/connectors/repositories'), 'disconnectEverywhere').mockRejectedValueOnce(new Error('Down'))
  await expect(send(database, { ...first, disconnect: ['x'] })).rejects.toThrow('Down')
  insert.mockRestore()

  await send(database, first)
  expect(await links(database, one.id)).toHaveLength(1)
  // The same message with other content shows that it is not looked at.
  expect(await send(database, { ...first, pullRequest: base })).toEqual({ status: 202 })
  expect(await links(database, one.id)).toHaveLength(1)
}))

test('forgets deliveries after a week', () => inRollbackTransaction(async (database) => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000)
  await database.insert(connectorDelivery).values([{ connectorId: 'acme', id: 'old', receivedAt: daysAgo(8) }, { connectorId: 'acme', id: 'recent', receivedAt: daysAgo(6) }])
  await send(database, { delivery: 'new', pullRequest: base })
  expect((await database.select({ id: connectorDelivery.id }).from(connectorDelivery).orderBy(asc(connectorDelivery.id))).map(({ id }) => id)).toEqual(['new', 'recent'])
}))

test('disconnects the repositories the connector lost, in every project, and keeps the links', () => inRollbackTransaction(async (database) => {
  const { one, two } = await seed(database)
  await connect(database, two.id)
  await connect(database, one.id, 'kept')
  await connect(database, one.id, 'repo', 'other')
  await report(database, { title: `${one.prefix}-1` })
  await send(database, { disconnect: ['repo', 'unknown'] })
  const gone = await database.select({ projectId: connectedRepository.projectId, connector: connectedRepository.connectorId, id: connectedRepository.externalId })
    .from(connectedRepository).where(isNotNull(connectedRepository.disconnectedAt))
  expect(gone).toHaveLength(2)
  expect(gone).toEqual(expect.arrayContaining([one, two].map(({ id }) => ({ projectId: id, connector: 'acme', id: 'repo' }))))
  expect(await links(database, one.id)).toHaveLength(1)
}))

test('the bot of the connector is the actor, and is not a person', () => inRollbackTransaction(async (database) => {
  const { ada, one } = await seed(database)
  await report(database, { title: `${one.prefix}-1` })
  await report(database, { title: `${one.prefix}-1`, state: 'merged', updatedAt: at(2) })

  const events = (await listCardEvents(database, `${one.prefix}-1`, ada))!
  expect(events).toHaveLength(2)
  for (const event of events) expect(event.actor).toEqual({ id: 'connector-acme', name: 'Acme', agent: false, app: true })
  expect(events.map(({ payload }) => payload)).toContainEqual({
    key: `${one.prefix}-1`, action: 'linked', repository: 'example/repo', number: 7, title: `${one.prefix}-1`, url: 'https://acme.test/repo/7'
  })

  expect((await listUsers(database)).map(({ name }) => name)).not.toContain('Acme')
  await expect(setAdmin(database, null, 'connector-acme', true)).rejects.toMatchObject({ reason: 'not_found' })
  await expect(addMember(database, ada, one.id, 'connector-acme', 'member')).rejects.toBeInstanceOf(PersonNotFoundError)
}))

/** Pastes the address of the pull request that the connector then finds, on card `number` of the project. */
const paste = (database: DatabaseTransaction, actorId: string, prefix: string, number = 1, changes: Partial<ConnectorPullRequest> = {}) => {
  pasted.mockResolvedValueOnce({ pullRequest: { ...base, ...changes } })
  return linkPullRequest(database, actorId, `${prefix}-${number}`, 'https://acme.test/repo/7')
}

test('a pasted pull request is linked without a key, and stays when a message does not name the card', () => inRollbackTransaction(async (database) => {
  const { ada, one } = await seed(database)
  await paste(database, ada, one.prefix)
  await paste(database, ada, one.prefix, 2)
  expect(pasted.mock.calls[0]![0]).toMatchObject({ url: 'https://acme.test/repo/7', repositories: [{ id: 'repo', name: 'example/repo' }], secrets: {} })
  await report(database, { state: 'merged', updatedAt: at(2) })

  expect(await links(database, one.id)).toEqual([{ number: 1, drives: true }, { number: 2, drives: true }])
  expect(await lines(database, one.id)).toEqual(['1 linked', '1 merged', '2 linked', '2 merged'])
  // The person linked it, the connector merged it.
  expect((await listCardEvents(database, `${one.prefix}-1`, ada))!.map(({ actor }) => actor!.name).sort()).toEqual(['Acme', 'Ada'])
  expect(await listCardPullRequests(database, ada, `${one.prefix}-1`)).toEqual({
    items: [{ id: expect.any(String), repository: 'example/repo', number: 7, title: 'A change', url: 'https://acme.test/repo/7', state: 'merged', disconnected: false }],
    linkExample: 'https://acme.test/repo/12'
  })
}))

test('a pasted pull request keeps driving when the description only mentions the card, and never drives from a fork', () => inRollbackTransaction(async (database) => {
  const { ada, one } = await seed(database)
  await paste(database, ada, one.prefix, 1)
  await paste(database, ada, one.prefix, 3, { id: 'pr-2', number: 8, fork: true })
  await report(database, { description: `See ${one.prefix}-1`, updatedAt: at(2) })
  expect(await links(database, one.id)).toEqual([{ number: 1, drives: true }, { number: 3, drives: false }])
}))

test('pasting tells the other cards of the pull request what changed since the last message', () => inRollbackTransaction(async (database) => {
  const { ada, one } = await seed(database)
  await report(database, { title: `${one.prefix}-3` })
  await paste(database, ada, one.prefix, 1, { title: `${one.prefix}-3`, state: 'merged', updatedAt: at(2) })
  expect(await lines(database, one.id)).toEqual(['1 linked', '3 linked', '3 merged'])
}))

test('a removed link stays away when its key is still there, until someone pastes it again', () => inRollbackTransaction(async (database) => {
  const { ada, one } = await seed(database)
  const key = `${one.prefix}-1`
  const shown = async () => (await listCardPullRequests(database, ada, key)).items
  await report(database, { title: key })
  const { id } = (await shown())[0]!
  await expect(paste(database, ada, one.prefix)).rejects.toMatchObject({ status: 409 })

  expect(await unlinkPullRequest(database, ada, key, id)).toEqual({ id })
  await expect(unlinkPullRequest(database, ada, key, id)).rejects.toMatchObject({ status: 404 })
  await report(database, { title: key, state: 'merged', updatedAt: at(2) })
  // Not even when the key went away in between.
  await report(database, { updatedAt: at(3) })
  await report(database, { title: key, updatedAt: at(4) })
  expect(await shown()).toEqual([])
  expect(await lines(database, one.id)).toEqual(['1 linked', '1 unlinked'])

  await paste(database, ada, one.prefix, 1, { updatedAt: at(5) })
  await report(database, { updatedAt: at(6) })
  expect(await shown()).toHaveLength(1)
  expect(await lines(database, one.id)).toEqual(['1 linked', '1 linked', '1 unlinked'])
}))

test('a disconnected repository keeps its links, marked, and they can be removed', () => inRollbackTransaction(async (database) => {
  const { ada, one } = await seed(database)
  const key = `${one.prefix}-1`
  const { id } = await paste(database, ada, one.prefix)
  await send(database, { disconnect: ['repo'] })
  expect(await listCardPullRequests(database, ada, key)).toMatchObject({ items: [{ id, disconnected: true }], linkExample: null })
  await unlinkPullRequest(database, ada, key, id)
  expect(await listCardPullRequests(database, ada, key)).toEqual({ items: [], linkExample: null })
}))

test('says why an address cannot be linked', () => inRollbackTransaction(async (database) => {
  const { ada, one } = await seed(database)
  const refusal = async (answer: unknown) => {
    pasted.mockResolvedValueOnce(answer)
    return linkPullRequest(database, ada, `${one.prefix}-1`, 'https://acme.test/x').then(() => 'linked', (error: Error) => error.message)
  }
  expect(await refusal({ problem: 'not_connected' })).toBe('That repository isn’t connected to this project.')
  expect(await refusal({ problem: 'not_found' })).toBe('That pull request doesn’t exist.')
  // Neither connector knows it.
  pasted.mockResolvedValue({})
  expect(await refusal({})).toBe('That is not a link to a pull request.')
  expect(await refusal({ pullRequest: { ...base, url: 'http://acme.test' } })).toBe('Acme didn’t answer. Try again later.')
  // The connector does not get to decide which repositories are the project's.
  expect(await refusal({ pullRequest: { ...base, repositoryId: 'elsewhere' } })).toBe('That repository isn’t connected to this project.')
  expect(await database.select().from(pullRequest)).toEqual([])
}))

test('an archived card and an archived project keep their pull requests as they are', () => inRollbackTransaction(async (database) => {
  const { ada, one } = await seed(database)
  const { id } = await paste(database, ada, one.prefix)
  const refused = async () => {
    await expect(linkPullRequest(database, ada, `${one.prefix}-1`, 'https://acme.test/repo/8')).rejects.toThrow(/archived/i)
    await expect(unlinkPullRequest(database, ada, `${one.prefix}-1`, id)).rejects.toThrow(/archived/i)
  }
  await database.update(card).set({ archivedAt: new Date() }).where(and(eq(card.projectId, one.id), eq(card.number, 1)))
  await refused()
  await database.update(card).set({ archivedAt: null })
  await database.update(project).set({ archivedAt: new Date() }).where(eq(project.id, one.id))
  await refused()
  expect(pasted).toHaveBeenCalledTimes(1)
}))
