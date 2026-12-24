import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'

import { listCardCustomFields } from './card-custom-fields'
import { listCardAssignees } from './card-assignees'
import { blockersFor } from './card-links'
import { listCardWatchers } from './card-watchers'
import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { cardLabel, label } from '#server/database/schema/label'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import { statusEvents } from '../projects/status-events'
import { cardColumns, cardStatusColumns } from './card-status'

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
      blockers: blockersFor(ownerId),
      number: card.number,
      type: card.type,
      parentCardId: card.parentCardId,
      epicId: card.epicId,
      estimate: card.estimate,
      dueDate: card.dueDate,
      priority: card.priority,
      issueKind: card.issueKind,
      title: card.title,
      description: card.description,
      backlogSection: card.backlogSection,
      ...cardStatusColumns,
      rank: card.rank,
      archivedAt: card.archivedAt,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt,
      projectId: project.id,
      projectName: project.name
    })
    .from(card)
    .innerJoin(project, eq(card.projectId, project.id))
    .where(and(
      isProjectMember(ownerId),
      eq(project.prefix, prefix),
      eq(card.number, number)
    ))
    .limit(1)

  if (!result) return

  const tasks = result.type === 'issue'
    ? await database.select({ ...cardColumns, blockers: blockersFor(ownerId) }).from(card).where(and(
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
    ? await database.select(cardColumns).from(card).where(and(
        eq(card.epicId, result.id), eq(card.projectId, result.projectId), eq(card.type, 'issue'), isNull(card.archivedAt)
      )).orderBy(asc(card.rank))
    : []

  const labels = await database
    .select({ id: label.id, name: label.name, color: label.color, archived: sql<boolean>`${label.archivedAt} is not null` })
    .from(cardLabel)
    .innerJoin(label, eq(cardLabel.labelId, label.id))
    .where(and(eq(cardLabel.cardId, result.id), eq(cardLabel.projectId, result.projectId)))
    .orderBy(asc(sql`lower(${label.name})`), asc(label.id))

  const assignees = await listCardAssignees(database, [result.id, ...tasks.map(task => task.id), ...issues.map(issue => issue.id)])

  const watchers = await listCardWatchers(database, result.projectId, result.id)

  const customFields = result.type === 'issue' ? await listCardCustomFields(database, result.id, result.projectId) : undefined

  // Done now, and the latest status change (not updated_at, which any edit moves) was the move to done.
  const [latest] = result.status === 'done'
    ? (await database.execute<{ status: string, occurred_at: Date }>(sql`
        select s.status, s.occurred_at from (${statusEvents(result.projectId)}) s
        where s.aggregate_id = ${result.id}::text order by s.occurred_at desc, s.id desc limit 1`)).rows
    : []
  const completedAt = latest?.status === 'done' ? new Date(latest.occurred_at).toISOString() : null

  // Every card has a card.created event, so older cards need no stored creator.
  const [creator] = await database
    .select({ name: user.name })
    .from(domainEvent)
    .innerJoin(user, eq(domainEvent.actorId, user.id))
    .where(and(
      eq(domainEvent.projectId, result.projectId),
      eq(domainEvent.aggregateType, 'card'),
      eq(domainEvent.aggregateId, result.id),
      eq(domainEvent.type, 'card.created')
    ))
    .limit(1)

  const [archiver] = result.archivedAt
    ? await database.select({ name: user.name }).from(domainEvent)
        .innerJoin(user, eq(domainEvent.actorId, user.id))
        .where(and(
          eq(domainEvent.projectId, result.projectId),
          eq(domainEvent.aggregateType, 'card'),
          eq(domainEvent.aggregateId, result.id),
          eq(domainEvent.type, 'card.archived')
        ))
        .orderBy(desc(domainEvent.occurredAt))
        .limit(1)
    : []

  const keyFor = (number: number) => `${result.keyPrefix}-${number}`

  return {
    ...result,
    key: keyFor(result.number),
    completedAt,
    createdBy: creator ? { name: creator.name } : null,
    archivedBy: archiver ? { name: archiver.name } : null,
    parentCardKey: parent ? keyFor(parent.number) : null,
    assignees: assignees.get(result.id) ?? [],
    watchers,
    tasks: tasks.map(task => ({ ...task, key: keyFor(task.number), assignees: assignees.get(task.id) ?? [] })),
    epic: epic ? { key: keyFor(epic.number), title: epic.title } : null,
    issues: issues.map(issue => ({ ...issue, key: keyFor(issue.number), assignees: assignees.get(issue.id) ?? [] })),
    labels,
    customFields
  }
}
