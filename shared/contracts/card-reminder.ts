import { z } from 'zod'

import { REMINDER_NOTE_MAX_LENGTH, REMINDER_RECURRENCES } from '../constants/card'

function isTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

// The year bounds keep a recurrence from counting through centuries.
const time = z.iso.datetime({ offset: true }).refine(value => value >= '2000' && value < '2200', 'Give a time between 2000 and 2199')
const at = time.describe('When it is due, such as `2026-03-02T09:00:00+01:00`.')
const timeZone = z.string().max(64).refine(isTimeZone, 'Unknown time zone')
  .describe('IANA time zone, such as `Europe/Amsterdam`: a recurring reminder keeps its time of day there.')
const note = z.string().trim().max(REMINDER_NOTE_MAX_LENGTH).transform(value => value || null).nullable()
const recurrence = z.enum(REMINDER_RECURRENCES).nullable()

export const createReminderSchema = z.strictObject({ at, timeZone, note: note.optional(), recurrence: recurrence.optional() })
export const updateReminderSchema = createReminderSchema.partial()
export const snoozeReminderSchema = z.strictObject({ until: time.describe('A time in the future. A recurring reminder keeps its schedule after this occurrence.') })

export const completeReminderSchema = z.strictObject({ at: time.describe('The `at` of the reminder as you last read it. Returns 409 when it has moved since.') })

export const reminderResponseSchema = z.object({
  id: z.uuid(),
  at: z.iso.datetime(),
  timeZone: z.string(),
  recurrence: z.enum(REMINDER_RECURRENCES).nullable(),
  note: z.string().nullable(),
  createdBy: z.object({ id: z.string(), name: z.string() }),
  completedAt: z.iso.datetime().nullable()
})
export const reminderListResponseSchema = z.array(reminderResponseSchema)

export type CreateReminderInput = z.output<typeof createReminderSchema>
export type UpdateReminderInput = z.output<typeof updateReminderSchema>
export type ReminderResponse = z.output<typeof reminderResponseSchema>
