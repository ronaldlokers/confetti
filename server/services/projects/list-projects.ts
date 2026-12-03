import { asc, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { project } from '#server/database/schema/project'

type ProjectDatabase = Pick<Database, 'select'>

export function listProjects(database: ProjectDatabase, ownerId: string) {
  return database
    .select()
    .from(project)
    .where(eq(project.ownerId, ownerId))
    .orderBy(asc(project.name), asc(project.id))
}
