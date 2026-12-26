import { pgTable, primaryKey, timestamp, varchar } from 'drizzle-orm/pg-core'

/** The webhook messages handled in the last days, so one that is sent again does nothing. */
export const connectorDelivery = pgTable('connector_delivery', {
  connectorId: varchar('connector_id', { length: 50 }).notNull(),
  id: varchar('id', { length: 200 }).notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull()
}, table => [
  primaryKey({ columns: [table.connectorId, table.id] })
])
