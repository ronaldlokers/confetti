import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { project } from '#server/database/schema/project'

type ProjectDatabase = Pick<Database, 'select'>

export async function getProject(
  database: ProjectDatabase,
  projectId: string,
  ownerId: string
) {
  const [result] = await database
    .select()
    .from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId)))
    .limit(1)

  return result
}
