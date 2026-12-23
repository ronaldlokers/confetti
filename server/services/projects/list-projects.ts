import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { cardCategory } from '#server/services/cards/card-status'

type ProjectDatabase = Pick<Database, 'select' | 'selectDistinctOn'>

const issueCount = (condition: ReturnType<typeof sql>) =>
  sql<number>`count(*) filter (where ${card.type} = 'issue' and ${card.archivedAt} is null and ${condition})`.mapWith(Number)

/** Issue counts per project; open is everything not done, so it includes in progress. */
export const issueCounts = {
  openIssues: issueCount(sql`${cardCategory} <> 'done'`),
  inProgressIssues: issueCount(sql`${cardCategory} = 'in_progress'`),
  doneIssues: issueCount(sql`${cardCategory} = 'done'`)
}

/** Active projects the person is a member of (or, with `archived`, only the archived ones) with their role, owner name and issue and epic counts, computed in one grouped query. */
export async function listProjects(database: ProjectDatabase, actorId: string, readableProjectIds?: string[], archived = false) {
  const projects = await database
    .select({
      ...getTableColumns(project),
      role: projectMember.role,
      ownerName: user.name,
      ...issueCounts,
      epics: sql<number>`count(*) filter (where ${card.type} = 'epic')`.mapWith(Number),
      lastActivityAt: sql<Date>`greatest(${project.updatedAt}, max(${card.updatedAt}))`.mapWith(value => new Date(value))
    })
    .from(project)
    .innerJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, actorId)))
    .innerJoin(user, eq(user.id, project.ownerId))
    .leftJoin(card, eq(card.projectId, project.id))
    .where(and(
      archived ? isNotNull(project.archivedAt) : isNull(project.archivedAt),
      readableProjectIds && inArray(project.id, readableProjectIds)
    ))
    .groupBy(project.id, projectMember.role, user.name)
    .orderBy(asc(project.name), asc(project.id))

  if (!projects.length) return []

  // The most recently touched in-progress issue per project.
  const active = await database
    .selectDistinctOn([card.projectId], {
      projectId: card.projectId,
      number: card.number,
      title: card.title
    })
    .from(card)
    .where(and(
      inArray(card.projectId, projects.map(({ id }) => id)),
      eq(card.type, 'issue'),
      sql`${cardCategory} = 'in_progress'`,
      isNull(card.archivedAt)
    ))
    .orderBy(card.projectId, sql`${card.updatedAt} desc`)

  return projects.map((summary) => {
    const current = active.find(({ projectId }) => projectId === summary.id)

    return {
      ...summary,
      inProgressCard: current
        ? { key: `${summary.prefix}-${current.number}`, title: current.title }
        : null
    }
  })
}
