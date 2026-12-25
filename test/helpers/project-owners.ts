import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'

/**
 * Fixtures insert project rows directly; this gives each one its owner's Owner membership, as createProject does.
 * Key-share locks keep a project that another test file deletes at this moment from breaking the insert,
 * and the fixed order keeps two files that run this at the same moment from waiting for each other.
 */
export async function syncProjectOwners(database: Pick<Database, 'execute'>) {
  await database.execute(sql`insert into project_member (project_id, user_id, role)
    select p.id, p.owner_id, 'owner' from project p
    where not exists (select 1 from project_member m where m.project_id = p.id and m.user_id = p.owner_id)
    order by p.id for key share of p
    on conflict do nothing`)
}

/**
 * Takes a project's owner out of it. Another test file can run syncProjectOwners at any moment, which would give
 * them their Owner row back, so a stand-in becomes the project's `owner_id` first.
 * Returns the stand-in's email: hand it to registerCleanup().
 */
export async function removeProjectOwner(database: Pick<Database, 'transaction'>, projectId: string, userId: string) {
  const standIn = { id: randomUUID(), name: 'Stand-in Owner', email: `${randomUUID()}@example.com` }
  await database.transaction(async (transaction) => {
    await transaction.insert(user).values(standIn)
    await transaction.update(project).set({ ownerId: standIn.id }).where(eq(project.id, projectId))
    await transaction.delete(projectMember).where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId)))
  })
  return standIn.email
}
