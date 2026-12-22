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
import { CardProjectNotFoundError, createCard, createEpic } from './create-card'
import { CardEpicValidationError } from './update-card-epic'
import { createDefaultSections, SectionNotFoundError } from '#server/services/projects/sections'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { insertSectionAt } from '~~/test/helpers/sections'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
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
  await syncProjectOwners(transaction)

  if (!created) {
    throw new Error('Project was not returned after creation')
  }

  await createDefaultSections(transaction, created.id)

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

test('links a new issue to an epic of the same project in the same transaction', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const projectId = await createOwnedProject(transaction, actorId)
    const epic = await createEpic(transaction, actorId, projectId, { title: 'Epic', description: null })
    const created = await createCard(transaction, actorId, projectId, {
      title: 'Linked', description: null, backlogSection: 'inbox', epicKey: epic.key
    })
    const [stored] = await transaction.select().from(card).where(eq(card.id, created.id))
    const plain = await createCard(transaction, actorId, projectId, {
      title: 'Plain', description: null, backlogSection: 'inbox', epicKey: null
    })
    const [storedPlain] = await transaction.select().from(card).where(eq(card.id, plain.id))

    expect(stored).toMatchObject({ epicId: epic.id, type: 'issue', backlogSection: 'inbox' })
    expect(storedPlain?.epicId).toBeNull()
  })
})

test('rejects an epic key from another project or one that is not an epic', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const projectId = await createOwnedProject(transaction, actorId)
    const [otherProject] = await transaction.insert(project)
      .values({ ownerId: actorId, name: 'Other', prefix: 'OT' }).returning({ id: project.id })
    await syncProjectOwners(transaction)
    await createDefaultSections(transaction, otherProject!.id)
    const foreignEpic = await createEpic(transaction, actorId, otherProject!.id, { title: 'Foreign', description: null })
    const issue = await createCard(transaction, actorId, projectId, { title: 'Issue', description: null, backlogSection: 'inbox' })
    const create = (epicKey: string) => createCard(transaction, actorId, projectId, {
      title: 'Nope', description: null, backlogSection: 'inbox', epicKey
    })

    await expect(create(foreignEpic.key)).rejects.toBeInstanceOf(CardEpicValidationError)
    await expect(create(issue.key)).rejects.toBeInstanceOf(CardEpicValidationError)
    await expect(create('CF-999')).rejects.toBeInstanceOf(CardEpicValidationError)
  })
})

test('creates a card in a stored section of the project and rejects one that is not', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const projectId = await createOwnedProject(transaction, actorId)
    const sprint = await insertSectionAt(transaction, projectId, 'Sprint 13', 1)
    const [other] = await transaction.insert(project).values({ ownerId: actorId, name: 'Other', prefix: 'OT' }).returning({ id: project.id })
    await syncProjectOwners(transaction)
    const foreignKey = await insertSectionAt(transaction, other!.id, 'Foreign', 0)

    const created = await createCard(transaction, actorId, projectId, { title: 'In sprint', description: null, backlogSection: sprint })

    expect(created.backlogSection).toBe(sprint)
    for (const backlogSection of ['nope', foreignKey]) {
      await expect(createCard(transaction, actorId, projectId, { title: 'Nowhere', description: null, backlogSection }))
        .rejects.toBeInstanceOf(SectionNotFoundError)
    }
    expect(await transaction.select().from(card).where(eq(card.projectId, projectId))).toHaveLength(1)
  })
})
