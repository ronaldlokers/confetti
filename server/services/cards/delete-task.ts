import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class TaskNotFoundError extends Error {
  constructor() {
    super('Task not found')
    this.name = 'TaskNotFoundError'
  }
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
    const [task] = await transaction
      .select({ id: card.id })
      .from(card)
      .innerJoin(project, eq(card.projectId, project.id))
      .where(and(
        eq(project.ownerId, actorId),
        eq(project.prefix, prefix),
        eq(card.number, number),
        eq(card.type, 'task')
      ))
      .limit(1)
    if (!task) throw new TaskNotFoundError()
    await transaction.delete(card).where(eq(card.id, task.id))
  })
}
