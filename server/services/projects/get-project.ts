import { and, eq, getTableColumns } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import { issueCounts } from './list-projects'

type ProjectDatabase = Pick<Database, 'select'>

/** An owned project with its issue counts, from one grouped query. */
export async function getProject(
  database: ProjectDatabase,
  projectId: string,
  ownerId: string
) {
  const [result] = await database
    .select({ ...getTableColumns(project), ...issueCounts })
    .from(project)
    .leftJoin(card, eq(card.projectId, project.id))
    .where(and(eq(project.id, projectId), isProjectMember(ownerId)))
    .groupBy(project.id)
    .limit(1)

  return result
}
