import { describe, expect, test } from 'vitest'

import { snoozePresets, toInstant, toWallTime } from './reminder-times'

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
