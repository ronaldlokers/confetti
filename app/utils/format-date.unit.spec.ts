import { afterEach, describe, expect, test, vi } from 'vitest'

import { dayKey, dueDateState, formatDate, formatTime, resolveTimeZone } from './format-date'

afterEach(() => vi.useRealTimers())

describe('formatDate', () => {
  test('23:30 local in Amsterdam (UTC+1) is that local day, not the next', () => {
    vi.useFakeTimers({ now: new Date('2026-12-12T12:00:00Z') })
    expect(formatDate('2026-12-10T22:30:00Z', 'en', 'Europe/Amsterdam')).toBe('Dec 10')
    expect(formatDate('2026-12-10T22:30:00Z', 'en', 'UTC')).toBe('Dec 10')
    expect(formatDate('2026-12-10T23:30:00Z', 'en', 'Europe/Amsterdam')).toBe('Dec 11')
  })

  test('a zone west of UTC shows the earlier day', () => {
    vi.useFakeTimers({ now: new Date('2026-12-12T12:00:00Z') })
    expect(formatDate('2026-12-11T03:00:00Z', 'en', 'America/Los_Angeles')).toBe('Dec 10')
  })

  test('the year shows only when it is not the current year in that zone', () => {
    // 2026-12-31 23:30 in Amsterdam is already 2027 there.
    vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00Z') })
    expect(formatDate('2026-12-31T23:30:00Z', 'en', 'Europe/Amsterdam')).toBe('Jan 1')
    expect(formatDate('2026-12-31T23:30:00Z', 'en', 'America/Los_Angeles')).toBe('Dec 31')
    expect(formatDate('2026-12-31T22:00:00Z', 'en', 'Europe/Amsterdam')).toBe('Dec 31, 2026')
    expect(formatDate('2026-12-31T22:00:00Z', 'en', 'UTC')).toBe('Dec 31')
  })

  test('an invalid zone falls back to UTC', () => {
    vi.useFakeTimers({ now: new Date('2026-12-12T12:00:00Z') })
    expect(formatDate('2026-12-10T23:30:00Z', 'en', 'Not/AZone')).toBe('Dec 10')
    expect(formatDate('2026-12-10T23:30:00Z', 'en')).toBe('Dec 10')
  })
})

describe('formatTime', () => {
  test('formats hour and minute in the zone', () => {
    expect(formatTime('2026-12-10T22:30:00Z', 'en-GB', 'Europe/Amsterdam')).toBe('23:30')
    expect(formatTime('2026-12-10T22:30:00Z', 'en-GB', 'Pacific/Auckland')).toBe('11:30')
    expect(formatTime('2026-12-10T22:30:00Z', 'en-GB', 'bogus')).toBe('22:30')
  })
})

describe('dayKey', () => {
  test('is the YYYY-MM-DD of the zone', () => {
    expect(dayKey('2026-12-10T23:30:00Z', 'Europe/Amsterdam')).toBe('2026-12-11')
    expect(dayKey('2026-12-10T23:30:00Z', 'America/Los_Angeles')).toBe('2026-12-10')
    expect(dayKey('2026-12-31T23:30:00Z', 'Europe/Amsterdam')).toBe('2027-01-01')
    expect(dayKey('2026-12-10T23:30:00Z', 'bogus')).toBe('2026-12-10')
  })
})

describe('resolveTimeZone', () => {
  test('keeps valid zones and replaces anything else with UTC', () => {
    expect(resolveTimeZone('Europe/Amsterdam')).toBe('Europe/Amsterdam')
    expect(resolveTimeZone('')).toBe('UTC')
    expect(resolveTimeZone(undefined)).toBe('UTC')
    expect(resolveTimeZone('<script>')).toBe('UTC')
    expect(resolveTimeZone('+01:00')).toBe('UTC')
    expect(resolveTimeZone('-05:00')).toBe('UTC')
  })
})

test('a due date expires at local midnight and completed cards never become overdue', () => {
  const instant = '2026-03-09T07:00:00Z'
  const due = '2026-03-08'
  const zone = 'America/Los_Angeles'
  expect(dueDateState(due, dayKey('2026-03-09T06:59:59Z', zone), false)).toBe('today')
  expect(dueDateState(due, dayKey(instant, zone), false)).toBe('late')
  expect(dueDateState(due, dayKey(instant, zone), true)).toBe('on')
  expect(dueDateState(due, dayKey(instant, 'Pacific/Honolulu'), false)).toBe('today')
  expect(dueDateState('2026-03-10', dayKey(instant, zone), false)).toBe('on')
})
