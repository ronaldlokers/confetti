import { and, eq, exists, sql, type SQL } from 'drizzle-orm'

import type { Database } from '#server/database'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { roleAllows, type ProjectMemberRole } from '#shared/constants/project'

export class ProjectForbiddenError extends Error {
  constructor() {
    super('Your role does not allow this')
    this.name = 'ProjectForbiddenError'
  }
}

/**
 * Where-condition for reading: the person is a member of `project` (any role). Put it where
 * `eq(project.ownerId, actorId)` was; people outside the project then see nothing, which answers 404.
 */
export function isProjectMember(actorId: string): SQL {
  return exists(
    sql`(select 1 from ${projectMember} where ${projectMember.projectId} = ${project.id} and ${projectMember.userId} = ${actorId})`
  )
}

type Target = { id: string } | { prefix: string }

/**
 * The project and the person's role when they are a member, undefined when they are not (the caller answers 404).
 * Throws ProjectForbiddenError (403) when the role is lower than `minimum`. Pass `lock` inside a transaction to lock the project row.
 */
export async function requireProjectRole(
  database: Pick<Database, 'select'>,
  actorId: string,
  target: Target,
  minimum: ProjectMemberRole,
  lock = false
) {
  const query = database.select({ id: project.id, prefix: project.prefix, name: project.name, archivedAt: project.archivedAt, role: projectMember.role }).from(project)
    .innerJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, actorId)))
    .where('id' in target ? eq(project.id, target.id) : eq(project.prefix, target.prefix))
    .limit(1)
  const [found] = await (lock ? query.for('update', { of: project }) : query)
  if (!found) return undefined
  if (!roleAllows(found.role, minimum)) throw new ProjectForbiddenError()
  return found
}
