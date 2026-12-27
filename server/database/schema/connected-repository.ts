import { boolean, pgTable, text, timestamp, unique, uuid, varchar } from 'drizzle-orm/pg-core'

import { user } from './auth'
import { project } from './project'

/**
 * A code repository a project uses, through a connector. Disconnecting keeps the row, so what points at it stays, and
 * connecting the same one again brings it back.
 */
export const connectedRepository = pgTable('connected_repository', {
  id: uuid('id').defaultRandom().primaryKey(),
  connectorId: varchar('connector_id', { length: 50 }).notNull(),
  projectId: uuid('project_id').notNull().references(() => project.id, { onDelete: 'cascade' }),
  /** The id at the service itself, which stays the same when the repository is renamed. */
  externalId: varchar('external_id', { length: 100 }).notNull(),
  name: varchar('name', { length: 300 }).notNull(),
  url: text('url').notNull(),
  connectedById: text('connected_by_id').references(() => user.id, { onDelete: 'set null' }),
  connectedAt: timestamp('connected_at', { withTimezone: true }).defaultNow().notNull(),
  disconnectedAt: timestamp('disconnected_at', { withTimezone: true }),
  /** When the last read of its pull requests that succeeded began. Null until the backfill is done. */
  syncedAt: timestamp('synced_at', { withTimezone: true }),
  syncFailed: boolean('sync_failed').notNull().default(false)
}, table => [
  unique('connected_repository_unique').on(table.projectId, table.connectorId, table.externalId)
])
