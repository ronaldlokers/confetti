import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq, sql } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { CardProjectNotFoundError, createCard } from './create-card'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

async function inRollbackTransaction(
  assertions: (transaction: DatabaseTransaction) => Promise<void>
) {
  try {
    await database.transaction(async (transaction) => {
      await assertions(transaction)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
}

async function createActor(transaction: DatabaseTransaction, name = 'Project Owner') {
  const actorId = randomUUID()

  await transaction.insert(user).values({
    id: actorId,
    name,
    email: `card-${actorId}@example.com`
  })

  return actorId
}

async function createOwnedProject(transaction: DatabaseTransaction, ownerId: string) {
  const [created] = await transaction
    .insert(project)
    .values({ ownerId, name: 'Confetti', prefix: 'CF' })
    .returning({ id: project.id })

  if (!created) {
    throw new Error('Project was not returned after creation')
  }

  return created.id
}

test('creates a card with its key and event in one transaction', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const projectId = await createOwnedProject(transaction, actorId)
    const created = await createCard(transaction, actorId, projectId, {
      title: ' Create the card API ',
      description: null,
      backlogSection: 'inbox'
    })
    const [event] = await transaction
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.aggregateId, created.id))

    expect(created).toMatchObject({
      projectId,
      number: 1,
      rank: 1,
      key: 'CF-1',
      title: 'Create the card API',
      description: null,
      backlogSection: 'inbox',
      status: 'todo'
    })
    expect(event).toMatchObject({
      type: 'card.created',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'card',
      aggregateId: created.id,
      payload: {
        key: 'CF-1',
        title: 'Create the card API',
        description: null,
        backlogSection: 'inbox',
        status: 'todo',
        rank: 1
      }
    })
  })
})

test('does not expose or modify another owner project', async () => {
  await inRollbackTransaction(async (transaction) => {
    const ownerId = await createActor(transaction)
    const otherActorId = await createActor(transaction, 'Other user')
    const projectId = await createOwnedProject(transaction, ownerId)

    await expect(
      createCard(transaction, otherActorId, projectId, {
        title: 'Forged card',
        description: null,
        backlogSection: 'inbox'
      })
    ).rejects.toBeInstanceOf(CardProjectNotFoundError)

    expect(await transaction.select().from(card).where(eq(card.projectId, projectId))).toEqual([])
  })
})

test('rolls back the card when its event cannot be stored', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const projectId = await createOwnedProject(transaction, actorId)
    await transaction.execute(sql`
      alter table ${domainEvent}
      add constraint domain_event_reject_rolled_back_card
      check (${domainEvent.payload}->>'title' <> 'Rolled back')
    `)

    await expect(
      createCard(transaction, actorId, projectId, {
        title: 'Rolled back',
        description: null,
        backlogSection: 'inbox'
      })
    ).rejects.toThrow()

    expect(await transaction.select().from(card).where(eq(card.projectId, projectId))).toEqual([])
  })
})
