import { sql } from 'drizzle-orm'
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { REMINDER_NOTE_MAX_LENGTH, REMINDER_RECURRENCES } from '../../../shared/constants/card'
import { user } from './auth'
import { card } from './card'
import { customField } from './custom-field'

/**
 * A reminder on a card, shared by everyone: the card's assignees, or its creator when there are none.
 * `due_at` is when it is due now, `slot_at` the scheduled time that occurrence belongs to (snoozing moves only
 * `due_at`) and `starts_at` the time a recurrence counts from. Only a one-off reminder gets `completed_at`.
 *
 * A relative reminder has `offset_days` and `time_of_day` and follows the card's due date, or its date field
 * `date_field_id`. Its three times are computed from that date and null while there is none.
 */
export const cardReminder = pgTable(
  'card_reminder',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cardId: uuid('card_id').notNull().references(() => card.id, { onDelete: 'cascade' }),
    createdById: text('created_by_id').notNull().references(() => user.id, { onDelete: 'restrict' }),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    slotAt: timestamp('slot_at', { withTimezone: true }),
    dueAt: timestamp('due_at', { withTimezone: true }),
    // The IANA zone of whoever set the schedule: a recurrence keeps its wall clock time there.
    timeZone: text('time_zone').notNull(),
    recurrence: text('recurrence', { enum: REMINDER_RECURRENCES }),
    note: text('note'),
    dateFieldId: uuid('date_field_id').references(() => customField.id, { onDelete: 'cascade' }),
    offsetDays: integer('offset_days'),
    timeOfDay: text('time_of_day'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    // The `due_at` that was last handed to push notifications: a snooze or the next occurrence differs, so it is sent.
    pushedFor: timestamp('pushed_for', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  table => [
    index('card_reminder_card_id_due_at_index').on(table.cardId, table.dueAt),
    check('card_reminder_recurrence_valid', sql`${table.recurrence} in (${sql.raw(REMINDER_RECURRENCES.map(value => `'${value}'`).join(', '))})`),
    check('card_reminder_relative_complete', sql`(${table.offsetDays} is null) = (${table.timeOfDay} is null) and (${table.dateFieldId} is null or ${table.offsetDays} is not null)`),
    check('card_reminder_relative_once', sql`${table.offsetDays} is null or ${table.recurrence} is null`),
    check('card_reminder_fixed_has_times', sql`${table.offsetDays} is not null or num_nonnulls(${table.startsAt}, ${table.slotAt}, ${table.dueAt}) = 3`),
    check('card_reminder_note_length', sql`char_length(${table.note}) between 1 and ${sql.raw(String(REMINDER_NOTE_MAX_LENGTH))}`)
  ]
)
