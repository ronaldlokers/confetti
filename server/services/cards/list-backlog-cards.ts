import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'

import { listCardAssignees } from './card-assignees'
import { blockersFor } from './card-links'
import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import { type CardFilters, cardFilters, cardLabels, customFieldFilters } from './card-filter-sql'
import { cardCategory, cardColumns } from './card-status'

type CardDatabase = Pick<Database, 'select'>

export async function listBacklogCards(
  database: CardDatabase,
  projectId: string,
  ownerId: string,
  filters: CardFilters & { archived?: boolean } = {}
) {
  const [ownedProject] = await database
    .select({ prefix: project.prefix })
    .from(project)
    .where(and(eq(project.id, projectId), isProjectMember(ownerId)))
    .limit(1)

  if (!ownedProject) return

  const fieldFilters = await customFieldFilters(database, projectId, filters.field)
  const task = alias(card, 'task')
  const epic = alias(card, 'epic')
  const subtasks = database.select({ one: sql`1` }).from(task).where(and(
    eq(task.parentCardId, card.id),
    eq(task.projectId, card.projectId)
  ))
  const cards = await database
    .select({
      ...cardColumns, blockers: blockersFor(ownerId),
      hasSubtasks: sql<boolean>`exists ${subtasks}`,
      labels: cardLabels(),
      epic: { number: epic.number, title: epic.title }
    })
    .from(card)
    .leftJoin(epic, and(eq(epic.id, card.epicId), eq(epic.projectId, card.projectId), eq(epic.type, 'epic')))
    .where(and(eq(card.projectId, projectId), eq(card.type, 'issue'),
      filters.archived ? isNotNull(card.archivedAt) : and(isNull(card.archivedAt), sql`${cardCategory} <> 'done'`),
      cardFilters(filters, ownedProject.prefix, epic.number, ownerId), fieldFilters))
    .orderBy(...filters.archived ? [desc(card.archivedAt), asc(card.rank)] : [asc(card.rank)])

  const assignees = await listCardAssignees(database, cards.map(item => item.id))

  return cards.map(({ epic, ...card }) => ({
    ...card,
    assignees: assignees.get(card.id) ?? [],
    key: `${ownedProject.prefix}-${card.number}`,
    epic: epic ? { key: `${ownedProject.prefix}-${epic.number}`, title: epic.title } : null
  }))
}
