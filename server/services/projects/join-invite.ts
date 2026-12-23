import { createHash } from 'node:crypto'

import { and, eq, sql } from 'drizzle-orm'

import type { Database } from '../../database/index.ts'
import { user } from '../../database/schema/auth.ts'
import { project } from '../../database/schema/project.ts'
import { projectInvite, projectInviteReservation } from '../../database/schema/project-invite.ts'
import { projectMember } from '../../database/schema/project-member.ts'
import type { InvitePreview } from '../../../shared/contracts/invite.ts'

// Relative imports only: server/registration.ts uses this and is loaded by lib/auth.ts outside Nuxt.

/** Name of the cookie that remembers a valid link while someone registers, so closed registration lets them in. */
export const INVITE_COOKIE = 'confetti_invite'

export const inviteSecretHash = (secret: string) => createHash('sha256').update(secret).digest('hex')

export class InviteUnavailableError extends Error {
  constructor(readonly state: Exclude<InvitePreview['state'], 'active'>) {
    super(`Invite link is ${state}`)
    this.name = 'InviteUnavailableError'
  }
}

type Row = Pick<typeof projectInvite.$inferSelect, 'revokedAt' | 'uses' | 'maxUses' | 'expiresAt'> & { archivedAt: Date | null, held: number }

/** Why a link does not work, in the order revoked, used up, expired; a link of an archived project counts as invalid. */
function unavailable(row: Row | undefined, now: Date): Exclude<InvitePreview['state'], 'active'> | undefined {
  if (!row || row.archivedAt) return 'invalid'
  if (row.revokedAt) return 'revoked'
  // Places held for people who registered through the link count as used.
  if (row.uses + row.held >= row.maxUses) return 'used'
  return row.expiresAt <= now ? 'expired' : undefined
}

const columns = {
  id: projectInvite.id,
  projectId: projectInvite.projectId,
  role: projectInvite.role,
  revokedAt: projectInvite.revokedAt,
  uses: projectInvite.uses,
  maxUses: projectInvite.maxUses,
  expiresAt: projectInvite.expiresAt,
  archivedAt: project.archivedAt,
  held: sql<number>`(select count(*)::int from project_invite_reservation r where r.invite_id = ${projectInvite.id})`.as('held')
}

/**
 * Locks the link row, then reads it in a second statement. The count of held places is a subquery, and a statement that
 * waited for the lock would still count with the snapshot it started with, missing a place held in the meantime.
 */
async function lockAndReadInvite(transaction: Pick<Database, 'select'>, secret: string) {
  const hash = inviteSecretHash(secret)
  await transaction.select({ id: projectInvite.id }).from(projectInvite).where(eq(projectInvite.secretHash, hash)).for('update')
  const [row] = await transaction.select(columns).from(projectInvite)
    .innerJoin(project, eq(project.id, projectInvite.projectId))
    .where(eq(projectInvite.secretHash, hash))
  return row
}

/** Whether a link works right now. Registration calls this to let a new account in while registration is closed. */
export async function inviteWorks(database: Pick<Database, 'select'>, secret: string) {
  const [row] = await database.select(columns).from(projectInvite)
    .innerJoin(project, eq(project.id, projectInvite.projectId))
    .where(eq(projectInvite.secretHash, inviteSecretHash(secret)))
  return !unavailable(row, new Date())
}

/**
 * Holds a place on a working link for a new account, so registration through a link cannot outgrow its uses.
 * False when the link does not work or is full. Registration calls this while it is closed.
 */
export async function reserveInviteSeat(database: Pick<Database, 'transaction'>, secret: string, email: string) {
  return database.transaction(async (transaction) => {
    const row = await lockAndReadInvite(transaction, secret)
    if (unavailable(row, new Date())) return false
    await transaction.insert(projectInviteReservation).values({ inviteId: row!.id, email: email.toLowerCase() }).onConflictDoNothing()
    return true
  })
}

/**
 * What the invitation page shows. Only a link that works gives out the project name; any other says why it stopped
 * and nothing more. `viewerId` is the signed-in person, if any, so the page can tell they are in the project already.
 */
export async function previewInvite(database: Pick<Database, 'select'>, secret: string, viewerId?: string): Promise<InvitePreview> {
  const [row] = await database.select({ ...columns, projectName: project.name, projectPrefix: project.prefix, creator: user.name })
    .from(projectInvite)
    .innerJoin(project, eq(project.id, projectInvite.projectId))
    .leftJoin(user, eq(user.id, projectInvite.createdBy))
    .where(eq(projectInvite.secretHash, inviteSecretHash(secret)))
  const why = unavailable(row, new Date())
  if (why) return { state: why }

  const [membership] = viewerId
    ? await database.select({ id: projectMember.userId }).from(projectMember)
        .where(and(eq(projectMember.projectId, row!.projectId), eq(projectMember.userId, viewerId)))
    : []
  return {
    state: 'active',
    project: { id: membership ? row!.projectId : null, name: row!.projectName, prefix: row!.projectPrefix },
    role: row!.role,
    createdBy: row!.creator,
    expiresAt: row!.expiresAt.toISOString(),
    member: !!membership
  }
}

/**
 * Adds the person to the project with the link's role and counts one use. The link row is locked, so a single-use link
 * cannot be used twice by people who open it at the same moment. Someone already in the project keeps their role and
 * does not use the link up. Throws InviteUnavailableError when the link does not work.
 */
export async function joinInvite(database: Pick<Database, 'transaction'>, userId: string, secret: string) {
  return database.transaction(async (transaction) => {
    const row = await lockAndReadInvite(transaction, secret)
    if (!row) throw new InviteUnavailableError('invalid')

    // The place this person's registration held, if any, turns into the use below.
    const [person] = await transaction.select({ email: user.email }).from(user).where(eq(user.id, userId))
    const [held] = person
      ? await transaction.delete(projectInviteReservation)
          .where(and(eq(projectInviteReservation.inviteId, row.id), eq(projectInviteReservation.email, person.email.toLowerCase())))
          .returning({ email: projectInviteReservation.email })
      : []
    if (held) row.held -= 1

    const [membership] = await transaction.select({ id: projectMember.userId }).from(projectMember)
      .where(and(eq(projectMember.projectId, row.projectId), eq(projectMember.userId, userId)))
    if (membership) return { projectId: row.projectId, joined: false }

    const now = new Date()
    const why = unavailable(row, now)
    if (why) throw new InviteUnavailableError(why)

    await transaction.insert(projectMember).values({ projectId: row.projectId, userId, role: row.role })
    await transaction.update(projectInvite).set({ uses: row.uses + 1, lastUsedAt: now }).where(eq(projectInvite.id, row.id))
    return { projectId: row.projectId, joined: true }
  })
}
