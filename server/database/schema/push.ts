import { sql } from 'drizzle-orm'
import { check, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

import { user } from './auth'
import { cardReminder } from './card-reminder'

/** The server's VAPID key pair, made on first use. One row. */
export const pushKey = pgTable(
  'push_key',
  {
    id: integer('id').primaryKey().default(1),
    publicKey: text('public_key').notNull(),
    privateKey: text('private_key').notNull()
  },
  table => [check('push_key_single', sql`${table.id} = 1`)]
)

/** A browser or installed app that a person turned due reminder notifications on for. */
export const pushSubscription = pgTable(
  'push_subscription',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastNotifiedAt: timestamp('last_notified_at', { withTimezone: true })
  },
  table => [index('push_subscription_user_id_index').on(table.userId)]
)

/** A notification still to be sent: one reminder occurrence to one device. Gone once sent or given up. */
export const pushDelivery = pgTable(
  'push_delivery',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reminderId: uuid('reminder_id').notNull().references(() => cardReminder.id, { onDelete: 'cascade' }),
    subscriptionId: uuid('subscription_id').notNull().references(() => pushSubscription.id, { onDelete: 'cascade' }),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull()
  },
  table => [unique('push_delivery_reminder_subscription').on(table.reminderId, table.subscriptionId)]
)
