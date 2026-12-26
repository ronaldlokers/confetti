import { and, asc, eq, isNull, max, ne, notExists, sql } from 'drizzle-orm'

import type { Database } from '../../database/index.ts'
import { adminRoleEvent } from '../../database/schema/admin-role-event.ts'
import { session, user } from '../../database/schema/auth.ts'
import { projectAgent } from '../../database/schema/project-agent.ts'

type Connection = Pick<Database, 'select' | 'transaction'>

export class AdminError extends Error {
  reason: 'forbidden' | 'not_found' | 'last_admin'

  constructor(reason: AdminError['reason']) {
    super(reason)
    this.reason = reason
  }
}

/** The first account of an installation becomes administrator. An existing installation is never promoted by signing up. */
export async function promoteFirstUser(database: Connection, userId: string) {
  // ponytail: two first sign-ups at the same instant promote nobody; the server command fixes that.
  await database.transaction(async (transaction) => {
    const others = transaction.select({ one: sql`1` }).from(user).where(ne(user.id, userId))
    const [promoted] = await transaction.update(user).set({ isAdmin: true })
      .where(and(eq(user.id, userId), notExists(others))).returning({ id: user.id })
    if (promoted) await transaction.insert(adminRoleEvent).values({ userId, granted: true })
  })
}

export async function requireAdmin(database: Connection, userId: string) {
  const [admin] = await database.select({ id: user.id }).from(user).where(and(eq(user.id, userId), eq(user.isAdmin, true)))
  if (!admin) throw new AdminError('forbidden')
}

/** Everyone with an account, so no agents and no connectors. `lastActiveAt` comes from the newest session, accurate to about a day. */
export async function listUsers(database: Connection) {
  return database.select({
    id: user.id,
    name: user.name,
    email: user.email,
    isAdmin: user.isAdmin,
    createdAt: user.createdAt,
    lastActiveAt: max(session.updatedAt)
  }).from(user)
    .leftJoin(session, eq(session.userId, user.id))
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
    .where(and(isNull(projectAgent.userId), isNull(user.connectorId)))
    .groupBy(user.id)
    .orderBy(asc(user.name), asc(user.id))
}

/** For the page that refuses someone: who to ask. */
export async function listAdministratorNames(database: Connection) {
  const rows = await database.select({ name: user.name }).from(user).where(eq(user.isAdmin, true)).orderBy(asc(user.name))
  return rows.map(row => row.name)
}

/** Gives or removes the role. `actorId` null is the server command, which needs no administrator. */
export async function setAdmin(database: Connection, actorId: string | null, userId: string, granted: boolean) {
  await database.transaction(async (transaction) => {
    // Locks every administrator, so two of them removing each other cannot leave none.
    const admins = (await transaction.select({ id: user.id }).from(user).where(eq(user.isAdmin, true)).orderBy(user.id).for('update'))
      .map(row => row.id)
    if (actorId !== null && !admins.includes(actorId)) throw new AdminError('forbidden')

    const [target] = await transaction.select({ isAdmin: user.isAdmin }).from(user)
      .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
      .where(and(eq(user.id, userId), isNull(projectAgent.userId), isNull(user.connectorId)))
    if (!target) throw new AdminError('not_found')
    if (target.isAdmin === granted) return
    if (!granted && admins.length === 1) throw new AdminError('last_admin')

    await transaction.update(user).set({ isAdmin: granted }).where(eq(user.id, userId))
    await transaction.insert(adminRoleEvent).values({ userId, actorId, granted })
  })
}

/** The server command `--make-admin <email>`, for installations that have no administrator yet. */
export async function makeAdminByEmail(database: Connection, email: string) {
  const [found] = await database.select({ id: user.id }).from(user).where(eq(user.email, email.trim().toLowerCase()))
  if (!found) throw new AdminError('not_found')
  await setAdmin(database, null, found.id, true)
}
