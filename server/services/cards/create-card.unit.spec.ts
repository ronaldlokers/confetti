import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq, sql } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { label } from '#server/database/schema/label'
import { project } from '#server/database/schema/project'
import { projectStatus } from '#server/database/schema/project-status'
import { CardProjectNotFoundError, createCard, createEpic } from './create-card'
import { ArchivedLabelError, LabelNotFoundError } from './card-labels'
import { StatusNotFoundError } from './card-status'
import { getCard } from './get-card'
import { CardEpicValidationError } from './update-card-epic'
import { createDefaultSections, SectionNotFoundError } from '#server/services/projects/sections'
import { uniquePrefix } from '~~/test/helpers/prefix'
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

async function createOwnedProject(transaction: DatabaseTransaction, ownerId: string, prefix = 'CF') {
  const [created] = await transaction
    .insert(project)
    .values({ ownerId, name: 'Confetti', prefix })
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

test('creates a card in a status by name or category, and records it only when it is not the default', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const projectId = await createOwnedProject(transaction, actorId, uniquePrefix())
    await transaction.insert(projectStatus).values({ projectId, name: 'Ready to build', category: 'todo', position: 4 })
    const create = async (status?: string) => {
      const created = await createCard(transaction, actorId, projectId, { title: 'Card', description: null, backlogSection: 'inbox', status })
      const events = await transaction.select().from(domainEvent).where(eq(domainEvent.aggregateId, created.id))
      expect(events.map(event => event.type)).toEqual(['card.created'])
      return { created, payload: events[0]!.payload }
    }

    const started = await create('in progress')
    expect(started.created).toMatchObject({ status: 'in_progress', statusName: 'In Progress' })
    expect(started.payload).toMatchObject({ status: 'in_progress', statusId: started.created.statusId, statusName: 'In Progress', statusSet: true })

    const ready = await create('Ready to build')
    expect(ready.created).toMatchObject({ status: 'todo', statusName: 'Ready to build' })
    expect(ready.payload).toMatchObject({ statusSet: true })

    for (const status of [undefined, 'todo', 'To Do']) {
      const plain = await create(status)
      expect(plain.created.statusName).toBe('To Do')
      expect(plain.payload).not.toHaveProperty('statusSet')
    }

    const done = await create('done')
    const [event] = await transaction.select().from(domainEvent).where(eq(domainEvent.aggregateId, done.created.id))
    expect((await getCard(transaction, done.created.key, actorId))?.completedAt).toBe(event!.occurredAt.toISOString())
  })
})

test('creates a card with labels, one event each', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const projectId = await createOwnedProject(transaction, actorId, uniquePrefix())
    const [bug, api] = await transaction.insert(label)
      .values([{ projectId, name: 'bug', color: 'slate' }, { projectId, name: 'API', color: 'slate' }]).returning()

    const created = await createCard(transaction, actorId, projectId, {
      title: 'Labelled', description: null, backlogSection: 'inbox', labelIds: [bug!.id, api!.id, bug!.id]
    })

    expect(created.labels.map(item => item.name)).toEqual(['API', 'bug'])
    const events = await transaction.select().from(domainEvent).where(eq(domainEvent.aggregateId, created.id))
    const added = events.filter(event => event.type === 'card.label.added')
    expect(events).toHaveLength(3)
    expect(added.map(event => event.payload.labelId).sort()).toEqual([bug!.id, api!.id].sort())
    expect(added.every(event => event.payload.key === created.key && event.actorId === actorId)).toBe(true)
  })
})

test('creates nothing for an unknown status, or a label that is archived or of another project', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const projectId = await createOwnedProject(transaction, actorId, uniquePrefix())
    const [other] = await transaction.insert(project).values({ ownerId: actorId, name: 'Other', prefix: uniquePrefix() }).returning()
    const [foreign, archived, good] = await transaction.insert(label).values([
      { projectId: other!.id, name: 'foreign', color: 'slate' },
      { projectId, name: 'archived', color: 'slate', archivedAt: new Date() },
      { projectId, name: 'good', color: 'slate' }
    ]).returning()
    await transaction.insert(projectStatus).values({ projectId: other!.id, name: 'Elsewhere', category: 'todo', position: 4 })
    const create = (input: { status?: string, labelIds?: string[] }) =>
      createCard(transaction, actorId, projectId, { title: 'Refused', description: null, backlogSection: 'inbox', ...input })

    await expect(create({ status: 'Elsewhere' })).rejects.toBeInstanceOf(StatusNotFoundError)
    await expect(create({ labelIds: [good!.id, foreign!.id] })).rejects.toBeInstanceOf(LabelNotFoundError)
    await expect(create({ labelIds: [good!.id, archived!.id] })).rejects.toBeInstanceOf(ArchivedLabelError)

    expect(await transaction.select().from(card).where(eq(card.projectId, projectId))).toEqual([])
    expect(await transaction.select().from(domainEvent).where(eq(domainEvent.projectId, projectId))).toEqual([])
  })
})
