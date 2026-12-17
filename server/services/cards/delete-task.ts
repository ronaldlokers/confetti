import { randomUUID } from 'node:crypto'

import { and, eq, inArray, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardComment } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { cardDeletedEventSchema } from '#shared/events/card'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class TaskNotFoundError extends Error {
  constructor() {
    super('Task not found')
    this.name = 'TaskNotFoundError'
  }
}

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/** Deletes a task with its comments and records it. The caller holds the project lock. */
export async function removeTask(transaction: Transaction, actorId: string, key: string, projectId: string, number: number) {
  const target = and(eq(card.projectId, projectId), eq(card.number, number), eq(card.type, 'task'))
  await transaction.delete(cardComment).where(inArray(cardComment.cardId, transaction.select({ id: card.id }).from(card).where(target)))
  const [task] = await transaction.delete(card).where(target).returning()
  if (!task) throw new TaskNotFoundError()
  await transaction.insert(domainEvent).values(cardDeletedEventSchema.parse({
    id: randomUUID(),
    type: 'card.deleted',
    version: 1,
    actorId,
    projectId: task.projectId,
    aggregateType: 'card',
    aggregateId: task.id,
    payload: { key, title: task.title, parentCardId: task.parentCardId },
    occurredAt: new Date()
  }))
}

export async function deleteTask(
  database: TransactionalDatabase,
  actorId: string,
  key: string
) {
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  return database.transaction(async (transaction) => {
    const [ownedProject] = await transaction.select({ id: project.id }).from(project)
      .where(and(eq(project.ownerId, actorId), eq(project.prefix, prefix)))
      .limit(1)
    if (!ownedProject) throw new TaskNotFoundError()

    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${ownedProject.id}))`)
    await assertProjectNotArchived(transaction, ownedProject.id)
    await removeTask(transaction, actorId, key, ownedProject.id, number)
  })
}
