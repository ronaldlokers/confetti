import { expect, test } from 'vitest'

import { elapsed, notificationGroup } from './notification-time'

test('days fall under today, yesterday, the rest of the week from Monday, and older', () => {
  // A Thursday.
  const thursday = ['2026-12-24', '2026-12-23', '2026-12-22', '2026-12-21', '2026-12-20'].map(day => notificationGroup(day, '2026-12-24'))
  expect(thursday).toEqual(['today', 'yesterday', 'week', 'week', 'older'])
  // On a Monday, Sunday is still yesterday; on a Sunday the week started six days ago.
  expect(['2026-12-20', '2026-12-19'].map(day => notificationGroup(day, '2026-12-21'))).toEqual(['yesterday', 'older'])
  expect(['2026-12-14', '2026-12-13'].map(day => notificationGroup(day, '2026-12-20'))).toEqual(['week', 'older'])
})

test('elapsed time counts whole units', () => {
  const now = Date.parse('2026-12-24T12:00:00Z')
  expect(['11:59:30', '11:59:00', '11:00:01', '11:00:00', '00:00:00'].map(time => elapsed(`2026-12-24T${time}Z`, now))).toEqual([
    { unit: 'now', count: 0 }, { unit: 'minutes', count: 1 }, { unit: 'minutes', count: 59 }, { unit: 'hours', count: 1 }, { unit: 'hours', count: 12 }
  ])
  expect(elapsed('2026-12-22T11:00:00Z', now)).toEqual({ unit: 'days', count: 2 })
  // A clock that runs behind the server's.
  expect(elapsed('2026-12-24T12:01:00Z', now)).toEqual({ unit: 'now', count: 0 })
})
