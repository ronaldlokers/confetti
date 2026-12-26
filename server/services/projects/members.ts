import { and, asc, desc, eq, ilike, isNull, notExists, or, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { unassignPerson } from '#server/services/cards/card-assignees'
import { requireProjectRole } from '#server/services/projects/project-access'
import type { ProjectMemberRole } from '#shared/constants/project'
import type { MemberResponse, PersonResponse } from '#shared/contracts/member'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class LastOwnerError extends Error {
  constructor() {
    super('A project needs at least one Owner')
    this.name = 'LastOwnerError'
  }
}

export class AlreadyMemberError extends Error {
  constructor() {
    super('This person is already in the project')
    this.name = 'AlreadyMemberError'
  }
}

export class PersonNotFoundError extends Error {
  constructor() {
    super('Person not found')
    this.name = 'PersonNotFoundError'
  }
}

/**
 * Runs `change` with the project row locked, so two changes to the Owners cannot both see the other Owner still there
 * and together leave the project without one. Returns false when the person is not a member.
 * With `actorId` it also checks the actor first (an Owner, or anyone leaving themselves) and refuses on an archived
 * project; it then returns undefined when the actor cannot see the project.
 */
async function changeMembership(
  database: TransactionalDatabase,
  projectId: string,
  userId: string,
  nextRole: ProjectMemberRole | null,
  actorId?: string
): Promise<boolean | undefined> {
  return database.transaction(async (transaction) => {
    await transaction.select({ id: project.id }).from(project).where(eq(project.id, projectId)).for('update')
    if (actorId) {
      const leaving = nextRole === null && actorId === userId
      if (!await requireProjectRole(transaction, actorId, { id: projectId }, leaving ? 'viewer' : 'owner')) return undefined
      await assertProjectNotArchived(transaction, projectId)
    }

    // Agents have their own pages and routes; a person's route never changes one.
    const [member] = await transaction.select({ role: projectMember.role }).from(projectMember)
      .leftJoin(projectAgent, eq(projectAgent.userId, projectMember.userId))
      .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId), isNull(projectAgent.userId)))
    if (!member) return false

    if (member.role === 'owner' && nextRole !== 'owner') {
      const [counted] = await transaction.select({ owners: sql<number>`count(*)::int` }).from(projectMember)
        .where(and(eq(projectMember.projectId, projectId), eq(projectMember.role, 'owner')))
      if ((counted?.owners ?? 0) <= 1) throw new LastOwnerError()
    }

    // A Viewer, or someone gone, is on no card. Without an actor the person is the one who made the change.
    if (nextRole !== 'owner' && nextRole !== 'member') await unassignPerson(transaction, actorId ?? userId, projectId, userId)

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

/** setMemberRole for a request: only an Owner may. Undefined when the actor is not in the project. */
export function setMemberRoleAs(database: TransactionalDatabase, actorId: string, projectId: string, userId: string, role: ProjectMemberRole) {
  return changeMembership(database, projectId, userId, role, actorId)
}

/** removeMember for a request: an Owner may remove anyone, anyone may remove themselves (leave). Undefined when the actor is not in the project. */
export function removeMemberAs(database: TransactionalDatabase, actorId: string, projectId: string, userId: string) {
  return changeMembership(database, projectId, userId, null, actorId)
}

/** The people in a project, Owners first. Email addresses only for an Owner. Undefined when the actor is not in the project. */
export async function listMembers(database: Pick<Database, 'select'>, actorId: string, projectId: string): Promise<MemberResponse[] | undefined> {
  const actor = await requireProjectRole(database, actorId, { id: projectId }, 'viewer')
  if (!actor) return undefined
  const rows = await database.select({ userId: user.id, name: user.name, email: user.email, role: projectMember.role }).from(projectMember)
    .innerJoin(user, eq(user.id, projectMember.userId))
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
    .where(and(eq(projectMember.projectId, projectId), isNull(projectAgent.userId)))
    .orderBy(desc(sql`${projectMember.role} = 'owner'`), asc(sql`lower(${user.name})`), asc(user.id))
  return rows.map(row => ({ ...row, email: actor.role === 'owner' ? row.email : null, you: row.userId === actorId }))
}

/** Gives an existing account access right away. Owners only; undefined when the actor is not in the project. */
export async function addMember(database: TransactionalDatabase, actorId: string, projectId: string, userId: string, role: ProjectMemberRole) {
  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner', true)) return undefined
    await assertProjectNotArchived(transaction, projectId)
    const [person] = await transaction.select({ id: user.id }).from(user)
      .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
      .where(and(eq(user.id, userId), isNull(projectAgent.userId), isNull(user.connectorId)))
    if (!person) throw new PersonNotFoundError()
    const added = await transaction.insert(projectMember).values({ projectId, userId, role }).onConflictDoNothing().returning({ userId: projectMember.userId })
    if (!added.length) throw new AlreadyMemberError()
    return true
  })
}

const SEARCH_LIMIT = 8
const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&')

/**
 * People an Owner can add: accounts outside the project whose name or email address contains `term` and who share another
 * project with the Owner, plus the one account whose email address is exactly `term` (so strangers cannot be browsed).
 * Owners only; undefined when the actor is not an Owner of the project.
 */
export async function searchPeople(database: Pick<Database, 'select'>, actorId: string, projectId: string, term: string): Promise<PersonResponse[] | undefined> {
  if (!await requireProjectRole(database, actorId, { id: projectId }, 'owner')) return undefined
  const sharedProject = sql<string | null>`(
    select p.name from project_member theirs
    join project_member mine on mine.project_id = theirs.project_id and mine.user_id = ${actorId}
    join project p on p.id = theirs.project_id
    where theirs.user_id = "user"."id" order by p.name limit 1)`
  const pattern = `%${escapeLike(term)}%`
  const rows = await database.select({ userId: user.id, name: user.name, email: user.email, sharedProject }).from(user)
    .where(and(
      notExists(database.select({ one: sql`1` }).from(projectAgent).where(eq(projectAgent.userId, user.id))),
      notExists(database.select({ one: sql`1` }).from(projectMember).where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, user.id)))),
      or(
        sql`lower(${user.email}) = lower(${term})`,
        and(sql`${sharedProject} is not null`, or(ilike(user.name, pattern), ilike(user.email, pattern)))
      )
    ))
    .orderBy(asc(sql`lower(${user.name})`), asc(user.id))
    .limit(SEARCH_LIMIT)
  return rows
}
