import { and, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import type { ProjectMemberRole } from '#shared/constants/project'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class LastOwnerError extends Error {
  constructor() {
    super('A project needs at least one Owner')
    this.name = 'LastOwnerError'
  }
}

/**
 * Runs `change` with the project row locked, so two changes to the Owners cannot both see the other Owner still there
 * and together leave the project without one. Returns false when the person is not a member.
 */
async function changeMembership(
  database: TransactionalDatabase,
  projectId: string,
  userId: string,
  nextRole: ProjectMemberRole | null
) {
  return database.transaction(async (transaction) => {
    await transaction.select({ id: project.id }).from(project).where(eq(project.id, projectId)).for('update')

    const [member] = await transaction.select({ role: projectMember.role }).from(projectMember)
      .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId)))
    if (!member) return false

    if (member.role === 'owner' && nextRole !== 'owner') {
      const [counted] = await transaction.select({ owners: sql<number>`count(*)::int` }).from(projectMember)
        .where(and(eq(projectMember.projectId, projectId), eq(projectMember.role, 'owner')))
      if ((counted?.owners ?? 0) <= 1) throw new LastOwnerError()
    }

    const target = and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId))
    if (nextRole) await transaction.update(projectMember).set({ role: nextRole }).where(target)
    else await transaction.delete(projectMember).where(target)
    return true
  })
}

/** Gives a member another role. Throws LastOwnerError when it would take the last Owner's role away. */
export function setMemberRole(database: TransactionalDatabase, projectId: string, userId: string, role: ProjectMemberRole) {
  return changeMembership(database, projectId, userId, role)
}

/** Takes a member out of the project. Throws LastOwnerError for the last Owner. */
export function removeMember(database: TransactionalDatabase, projectId: string, userId: string) {
  return changeMembership(database, projectId, userId, null)
}
