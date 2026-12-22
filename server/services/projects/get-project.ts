import { and, eq, getTableColumns } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { issueCounts } from './list-projects'

type ProjectDatabase = Pick<Database, 'select'>

/** A project the person is a member of, with their role and its issue counts, from one grouped query. */
export async function getProject(
  database: ProjectDatabase,
  projectId: string,
  actorId: string
) {
  const [result] = await database
    .select({ ...getTableColumns(project), role: projectMember.role, ...issueCounts })
    .from(project)
    .innerJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, actorId)))
    .leftJoin(card, eq(card.projectId, project.id))
    .where(eq(project.id, projectId))
    .groupBy(project.id, projectMember.role)
    .limit(1)

  return result
}
