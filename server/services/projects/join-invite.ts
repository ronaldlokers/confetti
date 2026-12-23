import { createHash } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import type { Database } from '../../database/index.ts'
import { user } from '../../database/schema/auth.ts'
import { project } from '../../database/schema/project.ts'
import { projectInvite } from '../../database/schema/project-invite.ts'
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

type Row = Pick<typeof projectInvite.$inferSelect, 'revokedAt' | 'uses' | 'maxUses' | 'expiresAt'> & { archivedAt: Date | null }

/** Why a link does not work, in the order revoked, used up, expired; a link of an archived project counts as invalid. */
function unavailable(row: Row | undefined, now: Date): Exclude<InvitePreview['state'], 'active'> | undefined {
  if (!row || row.archivedAt) return 'invalid'
  if (row.revokedAt) return 'revoked'
  if (row.uses >= row.maxUses) return 'used'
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
  archivedAt: project.archivedAt
}

/** Whether a link works right now. Registration calls this to let a new account in while registration is closed. */
export async function inviteWorks(database: Pick<Database, 'select'>, secret: string) {
  const [row] = await database.select(columns).from(projectInvite)
    .innerJoin(project, eq(project.id, projectInvite.projectId))
    .where(eq(projectInvite.secretHash, inviteSecretHash(secret)))
  return !unavailable(row, new Date())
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
    const [row] = await transaction.select(columns).from(projectInvite)
      .innerJoin(project, eq(project.id, projectInvite.projectId))
      .where(eq(projectInvite.secretHash, inviteSecretHash(secret)))
      .for('update', { of: projectInvite })
    if (!row) throw new InviteUnavailableError('invalid')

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
