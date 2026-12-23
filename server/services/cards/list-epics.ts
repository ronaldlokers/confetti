import { and, asc, count, eq, isNotNull, isNull, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import { listCardAssignees } from './card-assignees'
import { cardCategory, cardColumns } from './card-status'

export async function listEpics(database: Pick<Database, 'select'>, projectId: string, ownerId: string, includeArchived = false) {
  const [ownedProject] = await database
    .select({ prefix: project.prefix })
    .from(project)
    .where(and(eq(project.id, projectId), isProjectMember(ownerId)))
    .limit(1)

  if (!ownedProject) return

  const epics = await database.select(cardColumns).from(card)
    .where(and(eq(card.projectId, projectId), eq(card.type, 'epic'), includeArchived ? undefined : isNull(card.archivedAt)))
    .orderBy(asc(card.rank))

  // One grouped query for every epic's linked-issue progress (no per-epic lookups).
  const progress = await database
    .select({
      epicId: card.epicId,
      issueCount: count(),
      doneCount: count(sql`case when ${cardCategory} = 'done' then 1 end`),
      inProgressCount: count(sql`case when ${cardCategory} = 'in_progress' then 1 end`)
    })
    .from(card)
    .where(and(eq(card.projectId, projectId), eq(card.type, 'issue'), isNotNull(card.epicId), isNull(card.archivedAt)))
    .groupBy(card.epicId)
  const byEpic = new Map(progress.map(row => [row.epicId, row]))
  const assignees = await listCardAssignees(database, epics.map(epic => epic.id))

  return epics.map(epic => ({
    ...epic,
    key: `${ownedProject.prefix}-${epic.number}`,
    assignees: assignees.get(epic.id) ?? [],
    issueCount: byEpic.get(epic.id)?.issueCount ?? 0,
    doneCount: byEpic.get(epic.id)?.doneCount ?? 0,
    inProgressCount: byEpic.get(epic.id)?.inProgressCount ?? 0
  }))
}
