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
import { cardWatch } from '#server/database/schema/card-watch'
import { notification } from '#server/database/schema/notification'
import { projectStatus } from '#server/database/schema/project-status'
import { changeLink } from '#server/services/cards/card-links'
import { getPullRequestRules, updatePullRequestRules } from '#server/services/connectors/card-moves'
import { deleteStatus } from '#server/services/projects/statuses'
import { addMember, PersonNotFoundError } from '#server/services/projects/members'
import { listUsers, setAdmin } from '#server/services/admin/administrators'
import { createDefaultSections } from '#server/services/projects/sections'
import { listCardEvents } from '#server/services/cards/list-card-events'
import { runConnectorWebhook } from '#server/services/connectors/connectors'
import { linkPullRequest, listCardPullRequests, unlinkPullRequest } from '#server/services/connectors/card-pull-requests'
import { refreshed } from '#server/services/connectors/refresh'
import { queueSync } from '#server/services/connectors/sync'
import { namedCards } from '#server/services/connectors/pull-requests'
import type { ConnectorPullRequest, ConnectorWebhookResult } from '#shared/contracts/connectors'
import type { PullRequestRulesInput } from '#shared/contracts/pull-request-rules'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'

/** What the connectors answer about an address that a person pastes. */
const pasted = vi.fn<Connector['pullRequest']>()

const refresh = vi.fn<(target: string) => unknown>()

/** What the connectors answer about the pull requests of a repository. */
const sync = vi.fn<Connector['sync']>()

beforeEach(() => {
  refresh.mockReset()
  pasted.mockReset()
  sync.mockReset().mockResolvedValue({})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  connectors.length = 0
  for (const id of ['acme', 'other']) {
    const nothing = async () => ({})
    connectors.push({
      id, name: id === 'acme' ? 'Acme' : 'Other', icon: 'i-tabler-plug', scopes: ['admin', 'project'], pullRequestExample: 'https://acme.test/repo/12', page: nothing, action: nothing, callback: nothing,
      webhook: async ({ body }) => JSON.parse(body),
      pullRequest: async request => pasted(request),
      refresh: async ({ target }) => refresh(target),
      sync: async request => sync(request)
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
  base: 'main', defaultBranch: 'main', state: 'open', head: 'one', fork: false, updatedAt: at(1)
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
    items: [{ id: expect.any(String), repository: 'example/repo', number: 7, title: 'A change', url: 'https://acme.test/repo/7', state: 'merged', checks: 'none', review: 'none', disconnected: false }],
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

/** The seed with a rule for both events: "opened" goes to In progress, "merged" to Done. */
async function seedRules(database: DatabaseTransaction) {
  const seeded = await seed(database)
  const statuses = await database.select().from(projectStatus).where(eq(projectStatus.projectId, seeded.one.id)).orderBy(asc(projectStatus.position))
  const idOf = (category: string) => statuses.find(status => status.category === category)!.id
  const ids = { todo: idOf('todo'), progress: idOf('in_progress'), done: idOf('done') }
  await updatePullRequestRules(database, seeded.ada, seeded.one.id, { opened: ids.progress, merged: ids.done })
  return { ...seeded, ids, key: `${seeded.one.prefix}-1` }
}
const statusOf = async (database: DatabaseTransaction, projectId: string, number = 1) => (await database.select({ statusId: card.statusId }).from(card)
  .where(and(eq(card.projectId, projectId), eq(card.number, number))))[0]!.statusId
const setStatus = (database: DatabaseTransaction, projectId: string, statusId: string, number = 1) => database.update(card).set({ statusId })
  .where(and(eq(card.projectId, projectId), eq(card.number, number)))

test('moves a card when its pull request opens and merges, as the bot, and tells watchers', () => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  const [{ id: cardId }] = await database.select({ id: card.id }).from(card).where(and(eq(card.projectId, one.id), eq(card.number, 1))) as [{ id: string }]
  await database.insert(cardWatch).values({ projectId: one.id, cardId, userId: ada, watching: true })

  await report(database, { title: key, state: 'draft' })
  expect(await statusOf(database, one.id)).toBe(ids.todo)
  await report(database, { title: key, updatedAt: at(2) })
  expect(await statusOf(database, one.id)).toBe(ids.progress)

  // Another change to an open pull request does not undo what a person did since.
  await setStatus(database, one.id, ids.todo)
  await report(database, { title: key, branch: 'more', updatedAt: at(3) })
  expect(await statusOf(database, one.id)).toBe(ids.todo)

  await report(database, { title: key, state: 'merged', updatedAt: at(4) })
  expect(await statusOf(database, one.id)).toBe(ids.done)

  const [bot] = await database.select({ id: user.id }).from(user).where(eq(user.connectorId, 'acme'))
  const moved = await database.select({ actorId: domainEvent.actorId }).from(domainEvent)
    .where(and(eq(domainEvent.projectId, one.id), eq(domainEvent.type, 'card.updated')))
  expect(moved).toEqual([{ actorId: bot!.id }, { actorId: bot!.id }])
  expect(await database.select({ reason: notification.reason }).from(notification).where(eq(notification.userId, ada)))
    .toEqual([{ reason: 'watching' }, { reason: 'watching' }])
}))

test('a new pull request leaves a done card done', () => inRollbackTransaction(async (database) => {
  const { one, ids, key } = await seedRules(database)
  await setStatus(database, one.id, ids.done)
  await report(database, { title: key })
  expect(await statusOf(database, one.id)).toBe(ids.done)
}))

test('closing a pull request moves nothing', () => inRollbackTransaction(async (database) => {
  const { one, ids, key } = await seedRules(database)
  await report(database, { title: key, state: 'draft' })
  await report(database, { title: key, state: 'closed', updatedAt: at(2) })
  expect(await statusOf(database, one.id)).toBe(ids.todo)
}))

test.each(['merged', 'closed'] as const)('waits for every driving pull request, then moves when the last one is %s', state => inRollbackTransaction(async (database) => {
  const { one, ids, key } = await seedRules(database)
  const second = { id: 'pr-2', number: 8, title: key }
  await report(database, { title: key })
  await report(database, second)
  await report(database, { title: key, state: 'merged', updatedAt: at(2) })
  expect(await statusOf(database, one.id)).toBe(ids.progress)
  await report(database, { ...second, state, updatedAt: at(3) })
  expect(await statusOf(database, one.id)).toBe(ids.done)
}))

test('a key added later moves the card, but not a mention or a link made or removed by hand', () => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  await report(database, { description: `See ${key}` })
  expect(await statusOf(database, one.id)).toBe(ids.todo)
  await report(database, { description: `Closes ${key}`, updatedAt: at(2) })
  expect(await statusOf(database, one.id)).toBe(ids.progress)

  // The other card gets a merged pull request by hand.
  pasted.mockResolvedValue({ pullRequest: { ...base, id: 'pr-2', number: 8, state: 'merged' } })
  const { id } = (await linkPullRequest(database, ada, `${one.prefix}-3`, 'https://acme.test/repo/8'))!
  expect(await statusOf(database, one.id, 3)).toBe(ids.todo)
  await unlinkPullRequest(database, ada, `${one.prefix}-3`, id)
  expect(await statusOf(database, one.id, 3)).toBe(ids.todo)
}))

test('pasting before the merge event moves the other named cards at once, and the pasted one when the event arrives', () => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  const merged = { title: `${key} ${one.prefix}-3`, state: 'merged' as const }
  await paste(database, ada, one.prefix, 1, merged)
  expect(await statusOf(database, one.id, 3)).toBe(ids.done)
  expect(await statusOf(database, one.id)).toBe(ids.todo)

  await report(database, merged)
  expect(await statusOf(database, one.id)).toBe(ids.done)

  // Only once: what a person does afterwards stays.
  await setStatus(database, one.id, ids.todo)
  await report(database, { ...merged, updatedAt: at(2) })
  expect(await statusOf(database, one.id)).toBe(ids.todo)
}))

test('a later event leaves a pasted card that the pull request does not name, and a change moves it only once', () => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  const title = `${one.prefix}-3`
  await paste(database, ada, one.prefix, 1, { title })
  await report(database, { title })
  expect(await statusOf(database, one.id)).toBe(ids.todo)

  await report(database, { title, state: 'merged', updatedAt: at(2) })
  expect(await statusOf(database, one.id)).toBe(ids.done)
  await setStatus(database, one.id, ids.todo)
  await report(database, { title: `${key} ${title}`, state: 'merged', updatedAt: at(3) })
  expect(await statusOf(database, one.id)).toBe(ids.todo)
}))

test('moves tasks, but no epics and no blocked cards', () => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  await database.insert(card).values({ projectId: one.id, number: 4, rank: 4, title: 'Blocker' })
  const cards = await database.select({ id: card.id, number: card.number }).from(card).where(eq(card.projectId, one.id))
  const idOf = (number: number) => cards.find(row => row.number === number)!.id
  await database.insert(card).values({ projectId: one.id, number: 5, rank: 5, title: 'Task', type: 'task', parentCardId: idOf(1) })
  await changeLink(database, ada, `${one.prefix}-4`, { kind: 'blocks', target: key })

  await report(database, { title: `${key} ${one.prefix}-2 ${one.prefix}-5` })
  expect(await statusOf(database, one.id, 1)).toBe(ids.todo)
  expect(await statusOf(database, one.id, 2)).toBe(ids.todo)
  expect(await statusOf(database, one.id, 5)).toBe(ids.progress)
}))

test('only owners choose the statuses of their own project, and deleting one resets its rule', () => inRollbackTransaction(async (database) => {
  const { ada, one, two, ids } = await seedRules(database)
  const [foreign] = await database.select({ id: projectStatus.id }).from(projectStatus).where(eq(projectStatus.projectId, two.id))
  await expect(updatePullRequestRules(database, ada, one.id, { merged: foreign!.id })).rejects.toThrow('Choose a status of this project.')

  const bob = randomUUID()
  await database.insert(user).values({ id: bob, name: 'Bob', email: `${bob}@example.com` })
  await database.insert(projectMember).values({ projectId: one.id, userId: bob, role: 'member' })
  await expect(updatePullRequestRules(database, bob, one.id, { merged: null })).rejects.toThrow('Your role does not allow this')
  expect(await getPullRequestRules(database, bob, one.id)).toEqual({ opened: ids.progress, merged: ids.done, openedFrom: [], mergedFrom: [], mergedInto: 'default', mergedBranches: [] })

  await deleteStatus(database, ada, one.id, ids.progress)
  expect(await getPullRequestRules(database, ada, one.id)).toEqual({ opened: null, merged: ids.done, openedFrom: [], mergedFrom: [], mergedInto: 'default', mergedBranches: [] })
}))

test('a rule moves a card only out of its chosen statuses', () => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  await updatePullRequestRules(database, ada, one.id, { openedFrom: [ids.progress], mergedFrom: [ids.todo] })
  await report(database, { title: key })
  expect(await statusOf(database, one.id)).toBe(ids.todo)

  await setStatus(database, one.id, ids.progress)
  await report(database, { title: key, state: 'merged', updatedAt: at(2) })
  expect(await statusOf(database, one.id)).toBe(ids.progress)

  await setStatus(database, one.id, ids.todo)
  await report(database, { id: 'pr-2', number: 8, title: key, state: 'merged' })
  expect(await statusOf(database, one.id)).toBe(ids.done)
}))

test('choosing statuses to move from needs a target, keeps them when it changes, and drops them with it', () => inRollbackTransaction(async (database) => {
  const { ada, one, two, ids } = await seedRules(database)
  const [foreign] = await database.select({ id: projectStatus.id }).from(projectStatus).where(eq(projectStatus.projectId, two.id))
  await expect(updatePullRequestRules(database, ada, one.id, { openedFrom: [foreign!.id] })).rejects.toThrow('Choose a status of this project.')

  expect(await updatePullRequestRules(database, ada, one.id, { openedFrom: [ids.progress, ids.todo] }))
    .toMatchObject({ openedFrom: [ids.todo, ids.progress] })
  expect(await updatePullRequestRules(database, ada, one.id, { opened: ids.done })).toMatchObject({ openedFrom: [ids.todo, ids.progress] })
  expect(await updatePullRequestRules(database, ada, one.id, { opened: null })).toMatchObject({ openedFrom: [] })
  await expect(updatePullRequestRules(database, ada, one.id, { openedFrom: [ids.todo] })).rejects.toThrow('Choose where the card moves to first.')
}))

test('a deleted status is replaced in the "from" lists, and never leaves a rule open to any status', () => inRollbackTransaction(async (database) => {
  const { ada, one, ids } = await seedRules(database)
  const extra = await database.insert(projectStatus).values(['Ready', 'Waiting'].map((name, index) => (
    { projectId: one.id, name, category: 'todo' as const, position: 10 + index }
  ))).returning({ id: projectStatus.id })
  const [ready, waiting] = extra.map(row => row.id)
  await updatePullRequestRules(database, ada, one.id, { openedFrom: [ready!], mergedFrom: [ready!, ids.progress] })

  await deleteStatus(database, ada, one.id, ready!, waiting)
  expect(await getPullRequestRules(database, ada, one.id)).toMatchObject({ openedFrom: [waiting], mergedFrom: [ids.progress, waiting] })

  await deleteStatus(database, ada, one.id, waiting!)
  expect(await getPullRequestRules(database, ada, one.id)).toEqual({ opened: null, merged: ids.done, openedFrom: [], mergedFrom: [ids.progress], mergedInto: 'default', mergedBranches: [] })
}))

test.each(['unlinked by hand', 'in a disconnected repository'])('does not wait for an open pull request %s', how => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  await connect(database, one.id, 'other-repo')
  await report(database, { title: key })
  await report(database, { repositoryId: 'other-repo', id: 'pr-2', number: 8, title: key })
  if (how === 'unlinked by hand') {
    const [row] = await database.select({ id: pullRequest.id }).from(pullRequest).where(eq(pullRequest.externalId, 'pr-2'))
    await unlinkPullRequest(database, ada, key, row!.id)
  } else {
    await database.update(connectedRepository).set({ disconnectedAt: new Date() }).where(eq(connectedRepository.externalId, 'other-repo'))
  }
  await report(database, { title: key, state: 'merged', updatedAt: at(2) })
  expect(await statusOf(database, one.id)).toBe(ids.done)
}))

test.each<[PullRequestRulesInput, string, boolean]>([
  [{}, 'main', true],
  [{}, 'feature', false],
  [{ mergedInto: 'any' }, 'feature', true],
  [{ mergedInto: 'named', mergedBranches: ['develop', 'release/*'] }, 'develop', true],
  [{ mergedInto: 'named', mergedBranches: ['develop', 'release/*'] }, 'release/1/2', true],
  [{ mergedInto: 'named', mergedBranches: ['develop', 'release/*'] }, 'main', false],
  [{ mergedInto: 'named', mergedBranches: ['*-*-x'] }, 'a-x', false],
  [{ mergedInto: 'named' }, 'main', false],
  // Saved before Confetti kept the base.
  [{}, '', true]
])('with %j a merge into "%s" counts: %s', (input, into, counts) => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  if (Object.keys(input).length) await updatePullRequestRules(database, ada, one.id, input)
  await report(database, { title: key, state: 'merged', base: into })
  expect(await statusOf(database, one.id)).toBe(counts ? ids.done : ids.todo)
}))

test('one merge into a branch that counts is enough, and branches need a target', () => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  await report(database, { title: key })
  await report(database, { id: 'pr-2', number: 8, title: key, state: 'merged', base: 'feature' })
  await report(database, { title: key, state: 'merged', updatedAt: at(2) })
  expect(await statusOf(database, one.id)).toBe(ids.done)

  await updatePullRequestRules(database, ada, one.id, { merged: null })
  await expect(updatePullRequestRules(database, ada, one.id, { mergedInto: 'any' })).rejects.toThrow('Choose where the card moves to first.')
}))

test('waits for a draft too', () => inRollbackTransaction(async (database) => {
  const { one, ids, key } = await seedRules(database)
  await report(database, { id: 'pr-2', number: 8, title: key, state: 'draft' })
  await report(database, { title: key, state: 'merged' })
  expect(await statusOf(database, one.id)).toBe(ids.todo)
}))

const results = async (database: DatabaseTransaction) => {
  const [saved] = await database.select({ checks: pullRequest.checks, review: pullRequest.review }).from(pullRequest)
  return `${saved!.checks} ${saved!.review}`
}

test('keeps checks and review until told otherwise, and forgets the checks of an earlier commit', () => inRollbackTransaction(async (database) => {
  const { ada, one } = await seed(database)
  await report(database, { title: `${one.prefix}-1`, checks: 'passing', review: 'approved' })
  expect((await listCardPullRequests(database, ada, `${one.prefix}-1`)).items).toMatchObject([{ checks: 'passing', review: 'approved' }])

  await report(database, { title: `${one.prefix}-1`, updatedAt: at(2) })
  expect(await results(database)).toBe('passing approved')

  await report(database, { title: `${one.prefix}-1`, head: 'two', updatedAt: at(3) })
  expect(await results(database)).toBe('none approved')
}))

test('reads what a message names after answering it, once each, also after one that fails', () => inRollbackTransaction(async (database) => {
  await seed(database)
  refresh.mockImplementation((target) => {
    if (target === 'broken') throw new Error('Down')
    return { pullRequests: [{ ...base, checks: 'failing', review: 'changes_requested' }] }
  })

  const name = (targets: string[], repositoryId = 'repo') => send(database, { refresh: { repositoryId, targets } })
  expect(await name(['broken', 'commit'])).toEqual({ status: 202 })
  await name(['commit'])
  await name(['elsewhere'], 'not-connected')
  expect(refresh).not.toHaveBeenCalled()

  await refreshed('acme')
  expect(refresh.mock.calls).toEqual([['broken'], ['commit']])
  expect(await results(database)).toBe('failing changes_requested')

  await name(['commit'])
  await refreshed('acme')
  expect(refresh).toHaveBeenCalledTimes(3)
}))

const ago = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString()
const repositoryOf = async (database: DatabaseTransaction, projectId: string) => (await database.select().from(connectedRepository)
  .where(eq(connectedRepository.projectId, projectId)))[0]!

test.each<[string, Partial<ConnectorPullRequest>, boolean]>([
  ['merged days ago', { mergedAt: ago(48) }, false],
  ['merged an hour ago', { mergedAt: ago(1) }, true]
])('an event about a pull request %s that was never seen moves the card: %s', (_, changes, moves) => inRollbackTransaction(async (database) => {
  const { one, ids, key } = await seedRules(database)
  await report(database, { title: key, state: 'merged', updatedAt: ago(0), ...changes })
  expect(await statusOf(database, one.id)).toBe(moves ? ids.done : ids.todo)
  expect(await lines(database, one.id)).toEqual(['1 linked'])
}))

test('reads the history of a new repository page by page, links it and moves or tells nothing', () => inRollbackTransaction(async (database) => {
  const { ada, one, two, ids, key } = await seedRules(database)
  const [{ id: cardId }] = await database.select({ id: card.id }).from(card).where(and(eq(card.projectId, one.id), eq(card.number, 1))) as [{ id: string }]
  await database.insert(cardWatch).values({ projectId: one.id, cardId, userId: ada, watching: true })
  // The other project reads the same repository for itself, and is up to date.
  await connect(database, two.id)
  await database.update(connectedRepository).set({ syncedAt: new Date() }).where(eq(connectedRepository.projectId, two.id))
  const merged = { ...base, title: `${key} ${two.prefix}-1`, state: 'merged' as const, mergedAt: ago(1), updatedAt: ago(1) }
  sync.mockImplementation(async ({ cursor }) => cursor
    ? { pullRequests: [{ ...base, id: 'pr-2', number: 8, title: `${one.prefix}-3`, updatedAt: ago(1) }] }
    : { pullRequests: [merged], next: 'page-2' })

  const started = Date.now()
  await queueSync(database, { onlyNew: true })

  expect(sync.mock.calls.map(([{ repository, open, cursor }]) => [repository.id, open, cursor])).toEqual([['repo', true, undefined], ['repo', true, 'page-2']])
  const days = (started - Date.parse(sync.mock.calls[0]![0].since)) / (24 * 60 * 60_000)
  expect(days).toBeCloseTo(90, 2)
  expect(await lines(database, one.id)).toEqual(['1 linked', '3 linked'])
  expect(await statusOf(database, one.id)).toBe(ids.todo)
  expect(await statusOf(database, one.id, 3)).not.toBe(ids.progress)
  expect(await database.select().from(notification).where(eq(notification.userId, ada))).toEqual([])
  expect(await links(database, two.id)).toEqual([])
  const { syncedAt, syncFailed } = await repositoryOf(database, one.id)
  expect(syncedAt!.getTime()).toBeGreaterThanOrEqual(started)
  expect(syncFailed).toBe(false)
}))

test('a backfill leaves a link pasted by hand waiting for the next event', () => inRollbackTransaction(async (database) => {
  const { ada, one, ids, key } = await seedRules(database)
  pasted.mockResolvedValue({ pullRequest: { ...base, title: key, updatedAt: at(1) } })
  await linkPullRequest(database, ada, key, 'https://acme.test/repo/7')
  await setStatus(database, one.id, ids.todo)
  sync.mockResolvedValue({ pullRequests: [{ ...base, title: key, state: 'merged', updatedAt: ago(1) }] })
  await queueSync(database)
  expect(await database.select({ awaitsReport: cardPullRequest.awaitsReport }).from(cardPullRequest)).toContainEqual({ awaitsReport: true })
  expect(await statusOf(database, one.id)).toBe(ids.todo)
}))

test.each<[string, number, boolean]>([['an hour ago', 1, true], ['two days ago', 48, false]])('catching up on a merge of %s moves the card: %s', (_, hours, moves) => inRollbackTransaction(async (database) => {
  const { one, ids, key } = await seedRules(database)
  await report(database, { title: key, updatedAt: ago(72) })
  const lastRead = new Date(Date.now() - 60 * 60_000)
  await database.update(connectedRepository).set({ syncedAt: lastRead }).where(eq(connectedRepository.projectId, one.id))
  sync.mockResolvedValue({ pullRequests: [{ ...base, title: key, state: 'merged', mergedAt: ago(hours), updatedAt: ago(hours) }] })

  await queueSync(database)

  expect(sync.mock.calls[0]![0]).toMatchObject({ open: false, since: new Date(lastRead.getTime() - 5 * 60_000).toISOString() })
  expect(await statusOf(database, one.id)).toBe(moves ? ids.done : ids.progress)
  expect(await lines(database, one.id)).toEqual(['1 linked', '1 merged'])
}))

test('catching up on a pull request that opened two days ago only links it', () => inRollbackTransaction(async (database) => {
  const { one, ids, key } = await seedRules(database)
  await database.update(connectedRepository).set({ syncedAt: new Date(Date.now() - 72 * 60 * 60_000) }).where(eq(connectedRepository.projectId, one.id))
  sync.mockResolvedValue({ pullRequests: [{ ...base, title: key, updatedAt: ago(48) }] })
  await queueSync(database)
  expect(await lines(database, one.id)).toEqual(['1 linked'])
  expect(await statusOf(database, one.id)).toBe(ids.todo)
}))

test('a failed read is tried again from the same place', () => inRollbackTransaction(async (database) => {
  const { one } = await seed(database)
  sync.mockRejectedValueOnce(new Error('Down'))
  await queueSync(database)
  expect(await repositoryOf(database, one.id)).toMatchObject({ syncedAt: null, syncFailed: true })
  await queueSync(database, { onlyNew: true })
  expect(await repositoryOf(database, one.id)).toMatchObject({ syncedAt: expect.any(Date), syncFailed: false })
  expect(sync.mock.calls.map(([{ open }]) => open)).toEqual([true, true])

  // Connecting another one reads only what was never read.
  await queueSync(database, { onlyNew: true })
  expect(sync).toHaveBeenCalledTimes(2)
  await queueSync(database)
  expect(sync).toHaveBeenCalledTimes(3)
}))
