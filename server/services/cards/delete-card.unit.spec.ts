import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { env } from 'node:process'

import { eq, sql } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { createDefaultSections } from '#server/services/projects/sections'
import { cardTimelineEventSchema } from '#shared/contracts/card-timeline'
import { cardDeletedEventSchema } from '#shared/events/card'
import { allocateCardNumberAndRank } from './allocate-card-number-and-rank'
import { createCard, createEpic } from './create-card'
import { createTask } from './create-task'
import { deleteCard } from './delete-card'
import { getCard } from './get-card'
import { listCardEvents } from './list-card-events'
import { listProjectTimeline } from '#server/services/projects/list-project-timeline'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { updateCard, CardNotFoundError } from './update-card'
import { updateCardEpic } from './update-card-epic'
import { statusIdOf } from '~~/test/helpers/status'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl) throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
const database = createDatabase(databaseUrl)
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => database.$client.end())

// Everything runs in a transaction that is rolled back, so no rows are left behind.
async function inProject(run: (tx: Tx, ownerId: string, projectId: string) => Promise<void>) {
  try {
    await database.transaction(async (tx) => {
      const ownerId = randomUUID()
      await tx.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [created] = await tx.insert(project).values({ ownerId, name: 'Confetti', prefix: randomPrefix() }).returning()
      await syncProjectOwners(tx)
      await createDefaultSections(tx, created!.id)
      await run(tx, ownerId, created!.id)
      tx.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
}

// Prefixes are unique per owner only; a random one keeps a stray committed project from matching.
const randomPrefix = () => Array.from({ length: 4 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('')

const rows = (tx: Tx, projectId: string) => tx.select().from(card).where(eq(card.projectId, projectId))
const eventsFor = (tx: Tx, aggregateId: string) => tx.select().from(domainEvent).where(eq(domainEvent.aggregateId, aggregateId))

test('deleting an issue removes it and its tasks and records one card.deleted v2 event', () => inProject(async (tx, ownerId, projectId) => {
  const issue = await createCard(tx, ownerId, projectId, { title: 'Doomed', description: null, backlogSection: 'inbox' })
  const keep = await createCard(tx, ownerId, projectId, { title: 'Keep', description: null, backlogSection: 'inbox' })
  const first = await createTask(tx, ownerId, issue.key, { title: 'One' })
  const second = await createTask(tx, ownerId, issue.key, { title: 'Two' })
  await createTask(tx, ownerId, keep.key, { title: 'Other' })

  await deleteCard(tx, ownerId, issue.key)

  expect((await rows(tx, projectId)).map(row => row.title).sort()).toEqual(['Keep', 'Other'])
  expect(await getCard(tx, issue.key, ownerId)).toBeUndefined()
  const deleted = (await eventsFor(tx, issue.id)).filter(row => row.type === 'card.deleted')
  expect(deleted).toHaveLength(1)
  expect(cardDeletedEventSchema.parse(deleted[0])).toMatchObject({
    version: 2, actorId: ownerId, aggregateId: issue.id,
    payload: { key: issue.key, title: 'Doomed', type: 'issue', taskKeys: [first.key, second.key] }
  })
}))

test('the project timeline keeps listing a deleted issue and epic, without a current card', () => inProject(async (tx, ownerId, projectId) => {
  const epic = await createEpic(tx, ownerId, projectId, { title: 'Gone epic', description: null })
  const issue = await createCard(tx, ownerId, projectId, { title: 'Gone issue', description: null, backlogSection: 'inbox' })
  await deleteCard(tx, ownerId, issue.key)
  await deleteCard(tx, ownerId, epic.key)
  const { events } = (await listProjectTimeline(tx, projectId, ownerId, { limit: 20 }))!
  const deleted = events.filter(event => event.type === 'card.deleted')
  expect(deleted.map(event => [event.payload.key, event.card, event.version])).toEqual([
    [epic.key, null, 2], [issue.key, null, 2]
  ])
}))

test('deleting an epic unlinks its issues without touching status, section or rank', () => inProject(async (tx, ownerId, projectId) => {
  const epic = await createEpic(tx, ownerId, projectId, { title: 'Epic', description: null })
  const issue = await createCard(tx, ownerId, projectId, { title: 'Linked', description: null, backlogSection: 'inbox' })
  await updateCardEpic(tx, ownerId, issue.key, { epicKey: epic.key })
  await updateCard(tx, ownerId, issue.key, { status: 'in_progress' })
  const [before] = await tx.select().from(card).where(eq(card.id, issue.id))
  expect(before?.epicId).toBe(epic.id)

  await deleteCard(tx, ownerId, epic.key)

  const [after] = await tx.select().from(card).where(eq(card.id, issue.id))
  expect(after).toMatchObject({ epicId: null, statusId: await statusIdOf(tx, projectId, 'in_progress'), backlogSection: before!.backlogSection, rank: before!.rank, title: 'Linked' })
  expect(await getCard(tx, epic.key, ownerId)).toBeUndefined()
  const [deleted] = (await eventsFor(tx, epic.id)).filter(row => row.type === 'card.deleted')
  expect(cardDeletedEventSchema.parse(deleted)).toMatchObject({
    version: 2, payload: { key: epic.key, title: 'Epic', type: 'epic', unlinkedIssueKeys: [issue.key] }
  })
  // The issue's own history says it left the epic.
  expect(await listCardEvents(tx, issue.key, ownerId)).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'card.updated', payload: expect.objectContaining({ previous: { epicKey: epic.key }, changes: { epicKey: null } }) })
  ]))
}))

test('a deleted task behaves as before: v1 event with its parent', () => inProject(async (tx, ownerId, projectId) => {
  const issue = await createCard(tx, ownerId, projectId, { title: 'Parent', description: null, backlogSection: 'inbox' })
  const task = await createTask(tx, ownerId, issue.key, { title: 'Task' })
  await deleteCard(tx, ownerId, task.key)
  expect((await rows(tx, projectId)).map(row => row.id)).toEqual([issue.id])
  const [deleted] = (await eventsFor(tx, task.id)).filter(row => row.type === 'card.deleted')
  expect(deleted).toMatchObject({ version: 1, payload: { key: task.key, title: 'Task', parentCardId: issue.id } })
}))

test('a deleted key is gone for every follow-up call and another owner cannot delete it', () => inProject(async (tx, ownerId, projectId) => {
  const issue = await createCard(tx, ownerId, projectId, { title: 'Doomed', description: null, backlogSection: 'inbox' })
  await expect(deleteCard(tx, randomUUID(), issue.key)).rejects.toBeInstanceOf(CardNotFoundError)
  expect(await rows(tx, projectId)).toHaveLength(1)

  await deleteCard(tx, ownerId, issue.key)
  await expect(deleteCard(tx, ownerId, issue.key)).rejects.toBeInstanceOf(CardNotFoundError)
  await expect(updateCard(tx, ownerId, issue.key, { title: 'x' })).rejects.toBeInstanceOf(CardNotFoundError)
  await expect(createTask(tx, ownerId, issue.key, { title: 'x' })).rejects.toThrow()
  expect(await getCard(tx, issue.key, ownerId)).toBeUndefined()
  expect(await listCardEvents(tx, issue.key, ownerId)).toBeUndefined()
}))

test('numbers are never reused after deleting the highest card, whatever its type', () => inProject(async (tx, ownerId, projectId) => {
  const issue = await createCard(tx, ownerId, projectId, { title: 'One', description: null, backlogSection: 'inbox' })
  const task = await createTask(tx, ownerId, issue.key, { title: 'Two' })
  await deleteCard(tx, ownerId, task.key)
  const next = await createCard(tx, ownerId, projectId, { title: 'Three', description: null, backlogSection: 'inbox' })
  expect(next.number).toBeGreaterThan(task.number)

  await deleteCard(tx, ownerId, next.key)
  const epic = await createEpic(tx, ownerId, projectId, { title: 'Four', description: null })
  expect(epic.number).toBeGreaterThan(next.number)
}))

test('the counter starts at the highest number even for cards inserted without it', () => inProject(async (tx, _ownerId, projectId) => {
  await tx.insert(card).values({ projectId, number: 7, rank: 1, title: 'Manual' })
  expect((await allocateCardNumberAndRank(tx, projectId)).number).toBe(8)
}))

test('concurrent creates under the lock stay unique even after a delete', async () => {
  const ownerId = randomUUID()
  await database.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
  const [created] = await database.insert(project).values({ ownerId, name: 'Confetti', prefix: randomPrefix() }).returning()
  await syncProjectOwners(database)
  const projectId = created!.id
  try {
    await createDefaultSections(database, projectId)
    const first = await createCard(database, ownerId, projectId, { title: 'First', description: null, backlogSection: 'inbox' })
    await deleteCard(database, ownerId, first.key)
    const made = await Promise.all(['a', 'b', 'c'].map(title => createCard(database, ownerId, projectId, { title, description: null, backlogSection: 'inbox' })))
    const numbers = made.map(row => row.number).sort((a, b) => a - b)
    expect(numbers).toEqual([2, 3, 4])
  } finally {
    await database.transaction(async (transaction) => {
      // Events are immutable; the replica role skips that trigger (as the e2e cleanup does).
      await transaction.execute(sql`set local session_replication_role = replica`)
      await transaction.delete(domainEvent).where(eq(domainEvent.projectId, projectId))
      await transaction.delete(card).where(eq(card.projectId, projectId))
      await transaction.delete(section).where(eq(section.projectId, projectId))
      await transaction.delete(project).where(eq(project.id, projectId))
    })
    await database.delete(user).where(eq(user.id, ownerId))
  }
})

test('migration 0017 backfills the counter from live cards and recorded event keys', () => inProject(async (tx, ownerId, projectId) => {
  const [other] = await tx.insert(project).values({ ownerId, name: 'Other', prefix: 'OT' }).returning()
  await syncProjectOwners(tx)
  await tx.insert(card).values({ projectId, number: 3, rank: 1, title: 'Live' })
  const event = (aggregateId: string, key: unknown, projectIdOf = projectId) => tx.insert(domainEvent).values({
    type: 'card.created', version: 1, actorId: ownerId, projectId: projectIdOf, aggregateType: 'card', aggregateId, payload: { key }
  })
  await event('a', 'TE-12')
  await event('b', 'TE-5')
  await event('c', 'not a key')
  await event('d', 99999999999999)
  await event('e', 'TE-99999999999')
  await event('f', 'OT-4', other!.id)
  await tx.update(project).set({ lastCardNumber: 0 })

  const statements = readFileSync(new URL('../../database/migrations/0017_card_number_counter.sql', import.meta.url), 'utf8').split('--> statement-breakpoint')
  await tx.execute(sql.raw(statements[1]!))

  const counters = await tx.select({ id: project.id, last: project.lastCardNumber }).from(project)
    .where(eq(project.ownerId, ownerId))
  expect(counters.find(row => row.id === projectId)?.last).toBe(12)
  expect(counters.find(row => row.id === other!.id)?.last).toBe(4)
}))

test('the project timeline contract accepts a v2 deleted event and the card timeline too', () => {
  const base = { id: randomUUID(), occurredAt: new Date().toISOString(), actor: { id: 'u', name: 'U' } }
  for (const version of [1, 2]) {
    expect(cardTimelineEventSchema.safeParse({ ...base, version, type: 'card.deleted', payload: { key: 'TE-1', title: 'Gone', type: 'epic' } }).success).toBe(true)
  }
})
