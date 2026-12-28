import { describe, expect, test } from 'vitest'

import { countDue, snoozePresets, toInstant, toWallTime } from './reminder-times'

const zone = 'Europe/Amsterdam'
const presets = (now: string) => snoozePresets(new Date(now), zone).map(({ key, at }) => [key, at.toISOString()])

describe('reminder times', () => {
  test('reads and writes wall clock time in the zone', () => {
    expect(toInstant('2026-07-01', '09:00', zone)).toBe('2026-07-01T07:00:00.000Z')
    expect(toWallTime('2026-12-31T23:30:00.000Z', zone)).toEqual({ date: '2027-01-01', time: '00:30' })
  })

  test('offers later today, tomorrow and next Monday', () => {
    // Monday 28 December 2026, 10:00 in Amsterdam: next week is a week on, not today.
    expect(presets('2026-12-28T09:00:00Z')).toEqual([
      ['laterToday', '2026-12-28T17:00:00.000Z'],
      ['tomorrow', '2026-12-29T08:00:00.000Z'],
      ['nextWeek', '2027-01-04T08:00:00.000Z']
    ])
  })

  test('drops later today from 18:00 on', () => {
    expect(presets('2026-12-28T16:59:00Z').map(([key]) => key)).toContain('laterToday')
    expect(presets('2026-12-28T17:00:00Z').map(([key]) => key)).not.toContain('laterToday')
  })
})

test('counts reminders that are overdue or due today in the reader\'s zone', () => {
  // 10:00 on 28 December in Amsterdam.
  const now = Date.parse('2026-12-28T09:00:00Z')
  const at = ['2026-12-20T09:00:00Z', '2026-12-28T22:59:00Z', '2026-12-28T23:00:00Z'].map(time => ({ at: time }))
  expect(countDue(at, now, 'Europe/Amsterdam')).toBe(2)
  expect(countDue(at, now, 'Pacific/Auckland')).toBe(1)
})
