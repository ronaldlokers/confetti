import { and, asc, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { statusEvents } from '../projects/status-events'

type CardDatabase = Pick<Database, 'select' | 'execute'>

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

  // Done now, and the latest status change (not updated_at, which any edit moves) was the move to done.
  const [latest] = result.status === 'done'
    ? (await database.execute<{ status: string, occurred_at: Date }>(sql`
        select s.status, s.occurred_at from (${statusEvents(result.projectId)}) s
        where s.aggregate_id = ${result.id}::text order by s.occurred_at desc, s.id desc limit 1`)).rows
    : []
  const completedAt = latest?.status === 'done' ? new Date(latest.occurred_at).toISOString() : null

  const keyFor = (number: number) => `${result.keyPrefix}-${number}`

  return {
    ...result,
    key: keyFor(result.number),
    completedAt,
    parentCardKey: parent ? keyFor(parent.number) : null,
    tasks: tasks.map(task => ({ ...task, key: keyFor(task.number) })),
    epic: epic ? { key: keyFor(epic.number), title: epic.title } : null,
    issues: issues.map(issue => ({ ...issue, key: keyFor(issue.number) }))
  }
}
