import { and, asc, count, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import { projectStatus } from '#server/database/schema/project-status'

/** A project's statuses in board order with how many cards hold each, or undefined when the owner has no such project. */
export async function listStatuses(database: Pick<Database, 'select'>, projectId: string, ownerId: string) {
  const [owned] = await database.select({ id: project.id }).from(project)
    .where(and(eq(project.id, projectId), isProjectMember(ownerId)))
  if (!owned) return undefined
  return database.select({
    id: projectStatus.id, name: projectStatus.name, category: projectStatus.category, position: projectStatus.position,
    cardCount: count(card.id)
  }).from(projectStatus)
    .leftJoin(card, eq(card.statusId, projectStatus.id))
    .where(eq(projectStatus.projectId, projectId))
    .groupBy(projectStatus.id)
    .orderBy(asc(projectStatus.position))
}
