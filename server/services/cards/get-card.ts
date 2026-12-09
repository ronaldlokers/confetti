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
      epicId: card.epicId,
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

  const tasks = result.type === 'issue'
    ? await database.select().from(card).where(and(
        eq(card.parentCardId, result.id), eq(card.projectId, result.projectId), eq(card.type, 'task')
      )).orderBy(asc(card.rank))
    : []
  const [parent] = result.parentCardId
    ? await database
        .select({ number: card.number })
        .from(card)
        .where(and(eq(card.id, result.parentCardId), eq(card.projectId, result.projectId)))
        .limit(1)
    : []

  const [epic] = result.epicId
    ? await database.select({ number: card.number, title: card.title }).from(card).where(and(
        eq(card.id, result.epicId), eq(card.projectId, result.projectId), eq(card.type, 'epic')
      )).limit(1)
    : []
  const issues = result.type === 'epic'
    ? await database.select().from(card).where(and(
        eq(card.epicId, result.id), eq(card.projectId, result.projectId), eq(card.type, 'issue')
      )).orderBy(asc(card.rank))
    : []

  const keyFor = (number: number) => `${result.keyPrefix}-${number}`

  return {
    ...result,
    key: keyFor(result.number),
    parentCardKey: parent ? keyFor(parent.number) : null,
    tasks: tasks.map(task => ({ ...task, key: keyFor(task.number) })),
    epic: epic ? { key: keyFor(epic.number), title: epic.title } : null,
    issues: issues.map(issue => ({ ...issue, key: keyFor(issue.number) }))
  }
}
