import { parseDate, parseTime, toCalendarDateTime, toZoned } from '@internationalized/date'
import { and, eq, isNotNull, type SQL } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardCustomFieldValue } from '#server/database/schema/card-custom-field-value'
import { cardReminder } from '#server/database/schema/card-reminder'
import { customField } from '#server/database/schema/custom-field'

/** `days` after `date` at `time` on the wall clock of the zone. */
function relativeTime(date: string, days: number, time: string, timeZone: string): Date {
  return toZoned(toCalendarDateTime(parseDate(date).add({ days }), parseTime(time)), timeZone).toDate()
}

/**
 * Brings the relative reminders in `scope` in line with the date each follows, inside the caller's transaction.
 * Call it after anything that changes that date. A new time drops a snooze and a completion; no date makes the
 * reminder dormant, except a completed one, which stays completed until the date gives a different time.
 */
export async function syncRelativeReminders(database: Pick<Database, 'select' | 'update'>, scope: SQL) {
  const rows = await database
    .select({
      reminder: cardReminder,
      dueDate: card.dueDate,
      fieldDate: cardCustomFieldValue.dateValue,
      fieldArchivedAt: customField.archivedAt
    })
    .from(cardReminder)
    .innerJoin(card, eq(cardReminder.cardId, card.id))
    .leftJoin(customField, eq(cardReminder.dateFieldId, customField.id))
    .leftJoin(cardCustomFieldValue, and(eq(cardCustomFieldValue.cardId, cardReminder.cardId), eq(cardCustomFieldValue.fieldId, cardReminder.dateFieldId)))
    .where(and(isNotNull(cardReminder.offsetDays), scope))

  for (const { reminder, dueDate, fieldDate, fieldArchivedAt } of rows) {
    const date = reminder.dateFieldId === null ? dueDate : fieldArchivedAt ? null : fieldDate
    const next = date ? relativeTime(date, reminder.offsetDays!, reminder.timeOfDay!, reminder.timeZone) : null
    if (next?.getTime() === reminder.slotAt?.getTime() || (!next && reminder.completedAt)) continue
    await database.update(cardReminder)
      .set({ startsAt: next, slotAt: next, dueAt: next, completedAt: null })
      .where(eq(cardReminder.id, reminder.id))
  }
}
