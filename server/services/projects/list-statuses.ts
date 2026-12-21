import { and, asc, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { project } from '#server/database/schema/project'
import { projectStatus } from '#server/database/schema/project-status'

/** A project's statuses in board order, or undefined when the owner has no such project. */
export async function listStatuses(database: Pick<Database, 'select'>, projectId: string, ownerId: string) {
  const [owned] = await database.select({ id: project.id }).from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId)))
  if (!owned) return undefined
  return database.select({
    id: projectStatus.id, name: projectStatus.name, category: projectStatus.category, position: projectStatus.position
  }).from(projectStatus).where(eq(projectStatus.projectId, projectId)).orderBy(asc(projectStatus.position))
}
