import { sql } from 'drizzle-orm'
import { boolean, check, index, pgTable, primaryKey, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core'

import { user } from './auth'
import { project } from './project'

export const personalAccessToken = pgTable('personal_access_token', {
  id: uuid('id').defaultRandom().primaryKey(),
  ownerId: text('owner_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  prefix: varchar('prefix', { length: 12 }),
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  canCreateProjects: boolean('can_create_projects').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true })
}, table => [
  index('personal_access_token_owner_idx').on(table.ownerId),
  check('personal_access_token_hash_format', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check('personal_access_token_name_not_blank', sql`length(trim(${table.name})) > 0`)
])

export const tokenProject = pgTable('token_project', {
  tokenId: uuid('token_id').notNull().references(() => personalAccessToken.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').notNull().references(() => project.id, { onDelete: 'cascade' }),
  read: boolean('read').notNull(),
  write: boolean('write').notNull()
}, table => [
  primaryKey({ columns: [table.tokenId, table.projectId] }),
  check('token_project_has_capability', sql`${table.read} or ${table.write}`)
])
