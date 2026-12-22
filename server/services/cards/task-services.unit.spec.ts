import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { asc, eq, sql } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardCategory } from '#server/services/cards/card-status'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { createTask } from './create-task'
import { deleteTask } from './delete-task'
import { listCardEvents } from './list-card-events'
import { moveTask } from './move-task'
import { updateCard } from './update-card'
import { createDefaultSections } from '#server/services/projects/sections'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl) throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => database.$client.end())

async function withParent(run: (tx: DatabaseTransaction, parent: typeof card.$inferSelect & { key: string }, ownerId: string) => Promise<void>) {
  try {
    await database.transaction(async (tx) => {
      const ownerId = randomUUID()
      await tx.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [createdProject] = await tx.insert(project).values({ ownerId, name: 'Confetti', prefix: 'TE' }).returning()
      await syncProjectOwners(tx)
      await createDefaultSections(tx, createdProject!.id)
      const [parent] = await tx.insert(card).values({ projectId: createdProject!.id, number: 1, rank: 1, title: 'Parent' }).returning()
      await run(tx, { ...parent!, key: 'TE-1' }, ownerId)
      tx.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
}

const eventsFor = (tx: DatabaseTransaction, aggregateId: string) => tx.select().from(domainEvent).where(eq(domainEvent.aggregateId, aggregateId))

test('projects one stored subtask creation event into both timelines', () => withParent(async (tx, parent, ownerId) => {
  const task = await createTask(tx, ownerId, parent.key, { title: ' Task ' })
  expect(await eventsFor(tx, parent.id)).toEqual([])
  const events = await eventsFor(tx, task.id)
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({
    type: 'card.created', version: 1, actorId: ownerId, projectId: parent.projectId, aggregateType: 'card',
    payload: { parentCardId: parent.id }
  })
  expect(await listCardEvents(tx, parent.key, ownerId)).toMatchObject([{
    id: events[0]?.id, payload: { key: parent.key, taskKey: task.key, taskId: task.id, action: 'created', title: 'Task' }
  }])
  expect(await listCardEvents(tx, task.key, ownerId)).toMatchObject([{ id: events[0]?.id, type: 'card.created' }])
}))

test('records subtask edits and completion on the parent but not no-op updates', () => withParent(async (tx, parent, ownerId) => {
  const task = await createTask(tx, ownerId, parent.key, { title: 'Task' })
  await updateCard(tx, ownerId, task.key, { title: 'Edited', description: 'Details', status: 'done' })
  await updateCard(tx, ownerId, task.key, { status: 'done' })

  const parentUpdates = (await listCardEvents(tx, parent.key, ownerId))!.filter(event => 'action' in event.payload && event.payload.action === 'updated')
  expect(parentUpdates.map(event => event.payload)).toEqual([{
    key: parent.key, taskKey: task.key, taskId: task.id, action: 'updated', title: 'Edited',
    previous: { title: 'Task', description: null, status: 'todo', statusName: 'To Do' },
    changes: { title: 'Edited', description: 'Details', status: 'done', statusName: 'Done' }
  }])
  expect((await eventsFor(tx, task.id)).map(event => event.type)).toEqual(expect.arrayContaining(['card.created', 'card.updated']))
}))

test('rolls back a subtask edit when its audit event cannot be stored', () => withParent(async (tx, parent, ownerId) => {
  await tx.execute(sql`
    alter table ${domainEvent}
    add constraint domain_event_reject_subtask_edit
    check (${domainEvent.type} <> 'card.updated' or not (${domainEvent.payload} ? 'parentCardId')) not valid
  `)
  const task = await createTask(tx, ownerId, parent.key, { title: 'Task' })

  await expect(updateCard(tx, ownerId, task.key, { status: 'done' })).rejects.toMatchObject({
    cause: { constraint: 'domain_event_reject_subtask_edit' }
  })
  expect(await tx.select({ status: cardCategory }).from(card).where(eq(card.id, task.id))).toEqual([{ status: 'todo' }])
  expect(await eventsFor(tx, task.id)).toMatchObject([{ type: 'card.created' }])
  expect(await listCardEvents(tx, parent.key, ownerId)).toMatchObject([{ payload: { action: 'created' } }])
}))

test('records the before and after sibling positions of an explicit subtask move', () => withParent(async (tx, parent, ownerId) => {
  const first = await createTask(tx, ownerId, parent.key, { title: 'First' })
  await tx.insert(card).values({ projectId: parent.projectId, number: 3, rank: 5, title: 'Other issue' })
  const second = await createTask(tx, ownerId, parent.key, { title: 'Second' })
  await moveTask(tx, ownerId, second.key, { beforeTaskKey: first.key })
  await moveTask(tx, ownerId, second.key, { beforeTaskKey: first.key })

  const parentMoves = (await listCardEvents(tx, parent.key, ownerId))!.filter(event => 'action' in event.payload && event.payload.action === 'moved')
  expect(parentMoves.map(event => event.payload)).toEqual([{
    key: parent.key, taskKey: second.key, taskId: second.id, action: 'moved', title: 'Second', previousPosition: 2, position: 1
  }])
  expect(await listCardEvents(tx, second.key, ownerId)).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'card.moved', payload: expect.objectContaining({ previousPosition: 2, position: 1 }) })
  ]))
}))

test('retains the deleted subtask identity and title in parent history', () => withParent(async (tx, parent, ownerId) => {
  const task = await createTask(tx, ownerId, parent.key, { title: 'Task' })
  await expect(deleteTask(tx, randomUUID(), task.key)).rejects.toThrow('Task not found')
  await deleteTask(tx, ownerId, task.key)
  await expect(deleteTask(tx, ownerId, task.key)).rejects.toThrow('Task not found')
  const replacement = await createTask(tx, ownerId, parent.key, { title: 'Task' })
  expect(replacement.key).not.toBe(task.key)

  expect(await eventsFor(tx, parent.id)).toEqual([])
  const parentEvents = (await listCardEvents(tx, parent.key, ownerId))!
  expect(parentEvents).toHaveLength(3)
  expect(parentEvents.find(event => 'action' in event.payload && event.payload.action === 'deleted')?.payload).toEqual({
    key: parent.key, taskKey: task.key, taskId: task.id, action: 'deleted', title: 'Task'
  })
  expect(parentEvents.map(event => 'taskId' in event.payload && event.payload.taskId)).toContain(replacement.id)
  expect((await eventsFor(tx, task.id)).map(event => event.type)).toEqual(expect.arrayContaining(['card.created', 'card.deleted']))
  expect(await listCardEvents(tx, replacement.key, ownerId)).toMatchObject([{ type: 'card.created' }])
}))

test('creates, reorders, and deletes authorized child task cards', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [createdProject] = await transaction.insert(project).values({
        ownerId,
        name: 'Confetti',
        prefix: `TS${Math.floor(Math.random() * 100)}`
      }).returning({ id: project.id, prefix: project.prefix })
      await syncProjectOwners(transaction)
      if (!createdProject) throw new Error('Project was not returned')
      await createDefaultSections(transaction, createdProject.id)
      const [parent] = await transaction.insert(card).values({
        projectId: createdProject.id,
        number: 1,
        rank: 1,
        title: 'Parent'
      }).returning()
      if (!parent) throw new Error('Parent was not returned')

      const first = await createTask(transaction, ownerId, `${createdProject.prefix}-1`, { title: 'First task' })
      const [otherIssue] = await transaction.insert(card).values({
        projectId: createdProject.id,
        number: first.number + 1,
        rank: first.rank + 1,
        title: 'Other issue'
      }).returning()
      if (!otherIssue) throw new Error('Other issue was not returned')
      const second = await createTask(transaction, ownerId, `${createdProject.prefix}-1`, { title: 'Second task' })
      const moved = await moveTask(transaction, ownerId, second.key, { beforeTaskKey: first.key })
      expect(moved.rank).toBe(first.rank)
      const ordered = await transaction.select({ number: card.number, rank: card.rank })
        .from(card)
        .where(eq(card.projectId, createdProject.id))
        .orderBy(asc(card.rank))

      expect(ordered).toEqual([
        { number: parent.number, rank: parent.rank },
        { number: second.number, rank: first.rank },
        { number: otherIssue.number, rank: otherIssue.rank },
        { number: first.number, rank: second.rank }
      ])
      await deleteTask(transaction, ownerId, first.key)
      expect(await transaction.select({ id: card.id }).from(card).where(eq(card.id, first.id))).toHaveLength(0)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
})
