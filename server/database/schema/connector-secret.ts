import { pgTable, primaryKey, text, timestamp, varchar } from 'drizzle-orm/pg-core'

/** What a connector keeps, such as the key of its app. Encrypted: only services/connectors/secrets.ts reads and writes it. */
export const connectorSecret = pgTable('connector_secret', {
  connectorId: varchar('connector_id', { length: 50 }).notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}, table => [
  primaryKey({ columns: [table.connectorId, table.name] })
])
