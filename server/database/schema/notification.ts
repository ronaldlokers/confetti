import { sql } from 'drizzle-orm'
import { check, foreignKey, index, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core'

import { NOTIFICATION_REASONS, type NotificationReason } from '../../../shared/constants/notification'
import { card } from './card'
import { domainEvent } from './domain-event'
import { projectMember } from './project-member'

/**
 * Tells one person about one domain event on a card, and why they hear about it. Who did it and what changed is in the
 * event. Deleting the card or leaving the project removes the notification; deleting a comment does so in the service,
 * because comments are soft-deleted.
 */
export const notification = pgTable(
  'notification',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull(),
    cardId: uuid('card_id').notNull(),
    userId: text('user_id').notNull(),
    eventId: uuid('event_id').notNull().references(() => domainEvent.id, { onDelete: 'cascade' }),
    reason: varchar('reason', { length: 10 }).$type<NotificationReason>().notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [
    foreignKey({
      name: 'notification_card_fk',
      columns: [table.projectId, table.cardId],
      foreignColumns: [card.projectId, card.id]
    }).onDelete('cascade'),
    foreignKey({
      name: 'notification_member_fk',
      columns: [table.projectId, table.userId],
      foreignColumns: [projectMember.projectId, projectMember.userId]
    }).onDelete('cascade'),
    uniqueIndex('notification_event_user_unique').on(table.eventId, table.userId),
    index('notification_user_created_at_idx').on(table.userId, table.createdAt),
    index('notification_project_card_idx').on(table.projectId, table.cardId),
    index('notification_project_user_idx').on(table.projectId, table.userId),
    check('notification_reason_valid', sql`${table.reason} in (${sql.raw(NOTIFICATION_REASONS.map(reason => `'${reason}'`).join(', '))})`)
  ]
)
