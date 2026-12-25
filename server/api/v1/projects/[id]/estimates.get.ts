import { and, eq, isNull, sql } from 'drizzle-orm'
import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { isProjectMember } from '#server/services/projects/project-access'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!id.success) throw apiError(404, 'Project not found')

  // Keep the project row even when there are no issues, to distinguish an empty project from a missing one.
  const rows = await useDatabase().select({
    section: card.backlogSection,
    name: section.name,
    points: sql`coalesce(sum(${card.estimate}), 0)`.mapWith(Number),
    unestimated: sql`count(${card.id}) - count(${card.estimate})`.mapWith(Number)
  }).from(project)
    .leftJoin(card, and(eq(card.projectId, project.id), eq(card.type, 'issue'), isNull(card.archivedAt)))
    .leftJoin(section, and(eq(section.projectId, card.projectId), eq(section.key, card.backlogSection)))
    .where(and(eq(project.id, id.data), isProjectMember(user.id)))
    .groupBy(project.id, card.backlogSection, section.name)

  if (!rows.length) throw apiError(404, 'Project not found')
  return Object.fromEntries(rows.filter(row => row.section).map(row => [row.section, { name: row.name, points: row.points, unestimated: row.unestimated }]))
})
