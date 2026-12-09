import { and, asc, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'

type CardDatabase = Pick<Database, 'select'>

export async function getCard(
  database: CardDatabase,
  key: string,
  ownerId: string
) {
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  const [result] = await database
    .select({
      id: card.id,
      keyPrefix: project.prefix,
      number: card.number,
      type: card.type,
      parentCardId: card.parentCardId,
      title: card.title,
      description: card.description,
      backlogSection: card.backlogSection,
      status: card.status,
      rank: card.rank,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt,
      projectId: project.id,
      projectName: project.name
    })
    .from(card)
    .innerJoin(project, eq(card.projectId, project.id))
    .where(and(
      eq(project.ownerId, ownerId),
      eq(project.prefix, prefix),
      eq(card.number, number)
    ))
    .limit(1)

  if (!result) return

  const tasks = await database
    .select()
    .from(card)
    .where(eq(card.parentCardId, result.id))
    .orderBy(asc(card.rank))
  const [parent] = result.parentCardId
    ? await database
        .select({ number: card.number })
        .from(card)
        .where(eq(card.id, result.parentCardId))
        .limit(1)
    : []

  return {
    ...result,
    key: `${result.keyPrefix}-${result.number}`,
    parentCardKey: parent ? `${result.keyPrefix}-${parent.number}` : null,
    tasks: tasks.map(task => ({ ...task, key: `${result.keyPrefix}-${task.number}` }))
  }
}
