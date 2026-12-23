import { sql } from 'drizzle-orm'
import { check, index, integer, pgTable, primaryKey, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

import { user } from './auth'
import { project } from './project'

/**
 * A link that lets people without an account join a project. Lookups use `secretHash`. `secretCipher` holds the secret
 * encrypted (see services/projects/invites.ts) so an Owner can copy an active link again; `hint` is the start of the
 * secret and is all the list shows. A link never carries the Owner role.
 */
export const projectInvite = pgTable('project_invite', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id').notNull().references(() => project.id, { onDelete: 'cascade' }),
  createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  role: varchar('role', { length: 10 }).$type<'viewer' | 'member'>().notNull(),
  hint: varchar('hint', { length: 4 }).notNull(),
  secretHash: varchar('secret_hash', { length: 64 }).notNull().unique(),
  secretCipher: text('secret_cipher').notNull(),
  maxUses: integer('max_uses').notNull(),
  uses: integer('uses').default(0).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  // When the last use happened, so a used-up link knows how long it has been listed.
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true })
}, table => [
  index('project_invite_project_id_idx').on(table.projectId),
  check('project_invite_role_valid', sql`${table.role} in ('viewer', 'member')`),
  check('project_invite_hash_format', sql`${table.secretHash} ~ '^[0-9a-f]{64}$'`),
  check('project_invite_uses_valid', sql`${table.maxUses} >= 1 and ${table.uses} >= 0 and ${table.uses} <= ${table.maxUses}`)
])

/**
 * A place held on a link for someone who registered through it while registration was closed. It counts against the
 * link's uses until that person joins (which turns it into a use), so a link cannot create more accounts than it has uses.
 */
export const projectInviteReservation = pgTable('project_invite_reservation', {
  inviteId: uuid('invite_id').notNull().references(() => projectInvite.id, { onDelete: 'cascade' }),
  // Lowercase email of the new account; the account does not exist yet when the place is held.
  email: text('email').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
}, table => [primaryKey({ name: 'project_invite_reservation_pk', columns: [table.inviteId, table.email] })])
