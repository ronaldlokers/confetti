import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { env } from 'node:process'

import { and, desc, eq, getTableColumns, gt, isNull } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { projectInvite } from '#server/database/schema/project-invite'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import type { InviteCreateInput, InviteResponse } from '#shared/contracts/invite'

type TransactionalDatabase = Pick<Database, 'transaction'>

const DAY = 86_400_000
// Ended links stay listed this long. Links last at most 30 days, so one ended longer ago was created before 60 days ago.
const LISTED_AFTER_END = 30 * DAY
const NEVER_ENDED_BEFORE = LISTED_AFTER_END + 30 * DAY

const secretHash = (secret: string) => createHash('sha256').update(secret).digest('hex')

// The secret is encrypted with a key derived from the auth secret, so a database dump alone does not give out links.
function cipherKey() {
  const secret = env.CONFETTI_AUTH_SECRET
  if (!secret) throw new Error('CONFETTI_AUTH_SECRET is required')
  return createHash('sha256').update(`invite-link:${secret}`).digest()
}

function encrypt(secret: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', cipherKey(), iv)
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), body].map(part => part.toString('base64url')).join('.')
}

function decrypt(stored: string) {
  const [iv, tag, body] = stored.split('.').map(part => Buffer.from(part, 'base64url'))
  const decipher = createDecipheriv('aes-256-gcm', cipherKey(), iv!)
  decipher.setAuthTag(tag!)
  return Buffer.concat([decipher.update(body!), decipher.final()]).toString('utf8')
}

type Row = typeof projectInvite.$inferSelect & { creator: string | null }

/** Revoked beats used up beats expired: the reason a link stopped is the first one that applies. */
function statusOf(row: Row, now: Date): InviteResponse['status'] {
  if (row.revokedAt) return 'revoked'
  if (row.uses >= row.maxUses) return 'used'
  return row.expiresAt <= now ? 'expired' : 'active'
}

/** When a link stopped working, undefined while it still works. */
function endedAt(row: Row, status: InviteResponse['status']) {
  if (status === 'revoked') return row.revokedAt!
  if (status === 'used') return row.lastUsedAt ?? row.createdAt
  return status === 'expired' ? row.expiresAt : undefined
}

function toResponse(row: Row, now: Date): InviteResponse {
  const status = statusOf(row, now)
  return {
    id: row.id,
    hint: row.hint,
    role: row.role,
    status,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    maxUses: row.maxUses,
    uses: row.uses,
    createdBy: row.creator,
    path: status === 'active' ? `/join/${decrypt(row.secretCipher)}` : null
  }
}

const columns = { ...getTableColumns(projectInvite), creator: user.name }

/**
 * Creates a link. Only an Owner may; undefined when the actor is not in the project. The response carries the link.
 * Throws ProjectForbiddenError (403) for a lower role and ArchivedProjectError for an archived project.
 */
export async function createInvite(database: TransactionalDatabase, actorId: string, projectId: string, input: InviteCreateInput): Promise<InviteResponse | undefined> {
  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner')) return undefined
    await assertProjectNotArchived(transaction, projectId)

    const secret = randomBytes(32).toString('base64url')
    const now = new Date()
    const [created] = await transaction.insert(projectInvite).values({
      projectId,
      createdBy: actorId,
      role: input.role,
      hint: secret.slice(0, 4),
      secretHash: secretHash(secret),
      secretCipher: encrypt(secret),
      maxUses: input.maxUses,
      expiresAt: new Date(now.getTime() + input.expiresInDays * DAY)
    }).returning()
    const [creator] = await transaction.select({ name: user.name }).from(user).where(eq(user.id, actorId))
    return toResponse({ ...created!, creator: creator?.name ?? null }, now)
  })
}

/** The project's links, newest first: the ones that work, and those that stopped within the last 30 days. Owners only; undefined when the actor is not in the project. */
export async function listInvites(database: Pick<Database, 'select'>, actorId: string, projectId: string): Promise<InviteResponse[] | undefined> {
  if (!await requireProjectRole(database, actorId, { id: projectId }, 'owner')) return undefined
  const now = new Date()
  const rows = await database.select(columns).from(projectInvite)
    .leftJoin(user, eq(user.id, projectInvite.createdBy))
    .where(and(eq(projectInvite.projectId, projectId), gt(projectInvite.createdAt, new Date(now.getTime() - NEVER_ENDED_BEFORE))))
    .orderBy(desc(projectInvite.createdAt), desc(projectInvite.id))
  return rows.flatMap((row) => {
    const status = statusOf(row, now)
    const ended = endedAt(row, status)
    return !ended || now.getTime() - ended.getTime() < LISTED_AFTER_END ? [toResponse(row, now)] : []
  })
}

/** Stops a link at once. Only an Owner may. False when the link is not in the project; undefined when the actor is not. A link that already stopped stays as it was. */
export async function revokeInvite(database: TransactionalDatabase, actorId: string, projectId: string, inviteId: string): Promise<boolean | undefined> {
  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner')) return undefined
    await assertProjectNotArchived(transaction, projectId)
    const [found] = await transaction.select({ id: projectInvite.id }).from(projectInvite)
      .where(and(eq(projectInvite.id, inviteId), eq(projectInvite.projectId, projectId))).for('update')
    if (!found) return false
    await transaction.update(projectInvite).set({ revokedAt: new Date() })
      .where(and(eq(projectInvite.id, inviteId), isNull(projectInvite.revokedAt)))
    return true
  })
}
