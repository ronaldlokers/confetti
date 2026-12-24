import { index, json, pgTable, primaryKey, text, timestamp, varchar } from 'drizzle-orm/pg-core'

import { user } from './auth'

/**
 * The answer to a create request that carried an Idempotency-Key, so a retry gets it again instead of creating twice.
 * `response` is null only inside the transaction that creates the item. Rows expire after a day (see create-once.ts).
 */
export const idempotencyKey = pgTable('idempotency_key', {
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  key: varchar('key', { length: 255 }).notNull(),
  requestHash: varchar('request_hash', { length: 64 }).notNull(),
  response: json('response'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
}, table => [
  primaryKey({ columns: [table.userId, table.key] }),
  index('idempotency_key_created_at_index').on(table.createdAt)
])
