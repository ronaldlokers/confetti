import { sql } from 'drizzle-orm'
import { boolean, check, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

import { user } from './auth'
import { oauthClient } from './oauth'
import { project } from './project'

/** An app a person signed in to with OAuth. What it may do is in connected_app_project. */
export const connectedApp = pgTable('connected_app', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  clientId: text('client_id').notNull().references(() => oauthClient.clientId, { onDelete: 'cascade' }),
  canCreateProjects: boolean('can_create_projects').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true })
}, table => [
  unique('connected_app_user_client_unique').on(table.userId, table.clientId)
])

export const connectedAppProject = pgTable('connected_app_project', {
  connectedAppId: uuid('connected_app_id').notNull().references(() => connectedApp.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').notNull().references(() => project.id, { onDelete: 'cascade' }),
  read: boolean('read').notNull(),
  write: boolean('write').notNull()
}, table => [
  primaryKey({ columns: [table.connectedAppId, table.projectId] }),
  check('connected_app_project_has_capability', sql`${table.read} or ${table.write}`)
])
