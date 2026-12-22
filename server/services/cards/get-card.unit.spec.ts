import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { getCard } from './get-card'
import { serializeCardDetail } from '#server/utils/serialize-card-detail'
import { createDefaultSections } from '#server/services/projects/sections'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { statusIdOf } from '~~/test/helpers/status'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

test('gets a card by key only for its project owner', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      const otherOwnerId = randomUUID()

      await transaction.insert(user).values([
        { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
        { id: otherOwnerId, name: 'Other owner', email: `${otherOwnerId}@example.com` }
      ])
      const [createdProject] = await transaction
        .insert(project)
        .values({ ownerId, name: 'Confetti', prefix: 'CF' })
        .returning()
      await syncProjectOwners(transaction)

      if (!createdProject) {
        throw new Error('Project was not returned after creation')
      }

      await createDefaultSections(transaction, createdProject.id)

      await transaction.insert(card).values({
        projectId: createdProject.id,
        number: 1,
        rank: 1,
        title: 'Card details'
      })

      await expect(getCard(transaction, 'CF-1', ownerId)).resolves.toMatchObject({
        key: 'CF-1',
        title: 'Card details',
        projectId: createdProject.id,
        projectName: 'Confetti'
      })
      await expect(getCard(transaction, 'CF-1', otherOwnerId)).resolves.toBeUndefined()
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})

test('completedAt is the latest move to done and nothing else', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF' }).returning()
      await syncProjectOwners(transaction)
      await createDefaultSections(transaction, created!.id)
      const projectId = created!.id
      const cards = await transaction.insert(card).values([
        { projectId, number: 1, rank: 1, title: 'Done', statusId: await statusIdOf(transaction, projectId, 'done') },
        { projectId, number: 2, rank: 2, title: 'Reopened', statusId: await statusIdOf(transaction, projectId, 'done') },
        { projectId, number: 3, rank: 3, title: 'Redone', statusId: await statusIdOf(transaction, projectId, 'done') },
        { projectId, number: 4, rank: 4, title: 'Never moved', statusId: await statusIdOf(transaction, projectId, 'done') }
      ]).returning({ id: card.id, number: card.number })
      // CF-2's row still says done while its last status event reopened it: only the event condition can give null.
      const idOf = (number: number) => cards.find(row => row.number === number)!.id
      const event = (number: number, changes: Record<string, string>, at: string) => ({
        type: 'card.updated',
        version: 1,
        actorId: ownerId,
        projectId,
        aggregateType: 'card',
        aggregateId: idOf(number),
        payload: { key: `CF-${number}`, changes },
        occurredAt: new Date(at)
      })
      await transaction.insert(domainEvent).values([
        event(1, { status: 'done' }, '2026-12-01T10:00:00Z'),
        event(1, { title: 'Renamed' }, '2026-12-05T10:00:00Z'),
        event(1, { description: 'More' }, '2026-12-06T10:00:00Z'),
        event(2, { status: 'done' }, '2026-12-02T10:00:00Z'),
        event(2, { status: 'todo' }, '2026-12-03T10:00:00Z'),
        event(3, { status: 'done' }, '2026-12-02T10:00:00Z'),
        event(3, { status: 'todo' }, '2026-12-03T10:00:00Z'),
        event(3, { status: 'done' }, '2026-12-04T10:00:00Z')
      ])

      const completedAt = async (key: string) => (await getCard(transaction, key, ownerId))!.completedAt
      await expect(completedAt('CF-1')).resolves.toBe('2026-12-01T10:00:00.000Z')
      await expect(completedAt('CF-2')).resolves.toBeNull()
      await expect(completedAt('CF-3')).resolves.toBe('2026-12-04T10:00:00.000Z')
      await expect(completedAt('CF-4')).resolves.toBeNull()
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})

test('createdBy is the card.created actor, by name only', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      const email = `${ownerId}@example.com`
      const editorId = randomUUID()
      await transaction.insert(user).values([
        { id: ownerId, name: 'Ronald', email },
        { id: editorId, name: 'Editor', email: `${editorId}@example.com` }
      ])
      const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF' }).returning()
      await syncProjectOwners(transaction)
      await createDefaultSections(transaction, created!.id)
      const projectId = created!.id
      const [first] = await transaction.insert(card).values([
        { projectId, number: 1, rank: 1, title: 'Older card' },
        { projectId, number: 2, rank: 2, title: 'No event' }
      ]).returning({ id: card.id })
      // The other user's event comes first, so only the card.created filter picks the creator.
      await transaction.insert(domainEvent).values([
        { type: 'card.updated', version: 1, actorId: editorId, projectId, aggregateType: 'card', aggregateId: first!.id, payload: { key: 'CF-1', changes: { title: 'Older card' } }, occurredAt: new Date('2026-12-01T10:00:00Z') },
        { type: 'card.created', version: 1, actorId: ownerId, projectId, aggregateType: 'card', aggregateId: first!.id, payload: { key: 'CF-1', title: 'Older card' }, occurredAt: new Date('2026-12-02T10:00:00Z') }
      ])

      const detail = (await getCard(transaction, 'CF-1', ownerId))!
      expect(JSON.stringify(serializeCardDetail(detail))).not.toContain(email)
      expect(detail.createdBy).toEqual({ name: 'Ronald' })
      await expect(getCard(transaction, 'CF-2', ownerId)).resolves.toMatchObject({ createdBy: null })
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})
