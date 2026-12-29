import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'

import { listBoardCardFields } from './card-custom-fields'
import { listCardAssignees } from './card-assignees'
import { blockersFor } from './card-links'
import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import { section } from '#server/database/schema/section'
import { BOARD_DONE_RECENT_DAYS } from '#shared/constants/card'
import type { BoardDoneFilter } from '#shared/contracts/card'
import { statusEvents } from '../projects/status-events'
import { type CardFilters, cardFilters, cardLabels, customFieldFilters } from './card-filter-sql'
import { cardCategory, cardColumns } from './card-status'

type CardDatabase = Pick<Database, 'select'>

export async function listBoardCards(
  database: CardDatabase,
  projectId: string,
  ownerId: string,
  done: BoardDoneFilter = 'recent',
  now = new Date(),
  filters: CardFilters = {}
) {
  const [ownedProject] = await database
    .select({ prefix: project.prefix, boardSectionKey: project.boardSectionKey, mode: project.mode })
    .from(project)
    .where(and(eq(project.id, projectId), isProjectMember(ownerId)))
    .limit(1)

  if (!ownedProject) return

  // Kanban: the chosen section. Sprint mode: the active sprint, and without one the board is empty.
  const feedKey = ownedProject.mode === 'kanban'
    ? ownedProject.boardSectionKey
    : (await database.select({ key: section.key }).from(section)
        .where(and(eq(section.projectId, projectId), isNull(section.deletedAt), eq(section.sprintState, 'active')))
        .limit(1))[0]?.key
  if (!feedKey) return []

  // When a done card was completed: its latest status change, if that was the move to done (as in get-card).
  // A done card without any status event has no date: it counts as old. One correlated lookup in the same
  // query, bounded by the project's status events, so no query per card.
  const completedAt = sql<string | null>`case when ${cardCategory} = 'done' then (
    select case when s.status = 'done' then s.occurred_at end
    from (${statusEvents(projectId)}) s
    where s.aggregate_id = ${card.id}::text
    order by s.occurred_at desc, s.id desc limit 1) end`
  const cutoff = new Date(now.getTime() - BOARD_DONE_RECENT_DAYS * 86_400_000)

  const fieldFilters = await customFieldFilters(database, projectId, filters.field)
  const epic = alias(card, 'epic')
  const cards = await database
    .select({ ...cardColumns, blockers: blockersFor(ownerId), completedAt, labels: cardLabels(), epic: { number: epic.number, title: epic.title } })
    .from(card)
    .leftJoin(epic, and(eq(epic.id, card.epicId), eq(epic.projectId, card.projectId), eq(epic.type, 'epic')))
    .where(and(eq(card.projectId, projectId), eq(card.type, 'issue'), eq(card.backlogSection, feedKey), isNull(card.archivedAt),
      cardFilters(filters, ownedProject.prefix, epic.number, ownerId), fieldFilters,
      ownedProject.mode === 'sprints' || done === 'all' ? undefined : sql`(${cardCategory} <> 'done' or ${completedAt} >= ${cutoff.toISOString()}::timestamptz)`
    ))
    // Done: most recently completed first (cards without a date last); the other columns keep their rank.
    .orderBy(sql`${completedAt} desc nulls last`, asc(card.rank))

  const fields = await listBoardCardFields(database, projectId, cards.map(item => item.id))
  const assignees = await listCardAssignees(database, cards.map(item => item.id))

  return cards.map(({ epic, completedAt: _completedAt, ...card }) => ({
    ...card,
    customFields: fields.get(card.id) ?? [],
    assignees: assignees.get(card.id) ?? [],
    key: `${ownedProject.prefix}-${card.number}`,
    epic: epic ? { key: `${ownedProject.prefix}-${epic.number}`, title: epic.title } : null
  }))
}
