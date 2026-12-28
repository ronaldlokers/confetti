import { z } from 'zod'

import { REMINDER_MAX_OFFSET_DAYS, REMINDER_NOTE_MAX_LENGTH, REMINDER_RECURRENCES } from '../constants/card'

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

const days = z.int().min(-REMINDER_MAX_OFFSET_DAYS).max(REMINDER_MAX_OFFSET_DAYS)
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Give a time such as 09:00')
const relative = z.strictObject({
  fieldId: z.uuid().nullable().describe('A date custom field of the project, or null for the due date.'),
  days: days.describe('Days after the date; negative for days before it.'),
  time: timeOfDay.describe('Time of day in `timeZone`, such as `09:00`.')
})

const reminderInput = z.strictObject({
  at: at.optional(),
  relative: relative.optional().describe('Follow a date instead of a fixed `at`. Such a reminder cannot repeat.'),
  timeZone,
  note: note.optional(),
  recurrence: recurrence.optional()
})
const cannotRepeat = (value: { relative?: unknown, recurrence?: unknown }) => !(value.relative && value.recurrence)
const repeatMessage = 'A reminder that follows a date cannot repeat'

export const createReminderSchema = reminderInput
  .refine(value => (value.at === undefined) !== (value.relative === undefined), 'Give either at or relative')
  .refine(cannotRepeat, repeatMessage)
export const updateReminderSchema = reminderInput.partial()
  .refine(value => value.at === undefined || value.relative === undefined, 'Give either at or relative')
  .refine(cannotRepeat, repeatMessage)
export const snoozeReminderSchema = z.strictObject({ until: time.describe('A time in the future. A recurring reminder keeps its schedule after this occurrence.') })

export const completeReminderSchema = z.strictObject({ at: time.describe('The `at` of the reminder as you last read it. Returns 409 when it has moved since.') })

export const reminderResponseSchema = z.object({
  id: z.uuid(),
  at: z.iso.datetime().nullable().describe('Null while the date it follows is not set or its field is archived.'),
  relative: relative.nullable(),
  timeZone: z.string(),
  recurrence: z.enum(REMINDER_RECURRENCES).nullable(),
  note: z.string().nullable(),
  createdBy: z.object({ id: z.string(), name: z.string() }),
  completedAt: z.iso.datetime().nullable()
})
export const reminderListResponseSchema = z.array(reminderResponseSchema)

export const myReminderResponseSchema = reminderResponseSchema.pick({ id: true, recurrence: true, note: true }).extend({
  at: z.iso.datetime(),
  card: z.object({ key: z.string(), title: z.string() }),
  project: z.object({ id: z.uuid(), name: z.string() }),
  canChange: z.boolean().describe('Whether you may complete or snooze it.')
})
export const myReminderListResponseSchema = z.array(myReminderResponseSchema)

export type CreateReminderInput = z.output<typeof createReminderSchema>
export type UpdateReminderInput = z.output<typeof updateReminderSchema>
export type ReminderResponse = z.output<typeof reminderResponseSchema>
export type MyReminderResponse = z.output<typeof myReminderResponseSchema>
