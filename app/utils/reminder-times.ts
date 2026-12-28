import { dayKey } from './format-date'
import { fromAbsolute, getDayOfWeek, parseDate, parseTime, toCalendarDate, toCalendarDateTime, toZoned, type CalendarDate } from '@internationalized/date'

/** The instant of a date and time input read on the wall clock of the zone. */
export function toInstant(date: string, time: string, timeZone: string): string {
  return toZoned(toCalendarDateTime(parseDate(date), parseTime(time)), timeZone).toDate().toISOString()
}

/** The values a date and time input show for an instant in the zone. */
export function toWallTime(at: string, timeZone: string) {
  const zoned = fromAbsolute(new Date(at).getTime(), timeZone)
  return { date: toCalendarDate(zoned).toString(), time: `${String(zoned.hour).padStart(2, '0')}:${String(zoned.minute).padStart(2, '0')}` }
}

export type SnoozePreset = { key: 'laterToday' | 'tomorrow' | 'nextWeek', at: Date }

/** Later today at 18:00 while that is still ahead, tomorrow at 09:00 and next Monday at 09:00. */
export function snoozePresets(now: Date, timeZone: string): SnoozePreset[] {
  const today = toCalendarDate(fromAbsolute(now.getTime(), timeZone))
  const at = (date: CalendarDate, time: string) => new Date(toInstant(date.toString(), time, timeZone))
  const presets: SnoozePreset[] = [
    { key: 'laterToday', at: at(today, '18:00') },
    { key: 'tomorrow', at: at(today.add({ days: 1 }), '09:00') },
    // The en-GB week starts on Monday, which is day 0.
    { key: 'nextWeek', at: at(today.add({ days: 7 - getDayOfWeek(today, 'en-GB') }), '09:00') }
  ]
  return presets.filter(preset => preset.at > now)
}

/** How many of the reminders are overdue or due today: the top list of the Today page. */
export function countDue(reminders: { at: string }[], now: number, timeZone: string) {
  const today = dayKey(new Date(now).toISOString(), timeZone)
  return reminders.filter(reminder => dayKey(reminder.at, timeZone) <= today).length
}
