import { describe, expect, test } from 'vitest'

import type { CardSummaryResponse } from '#shared/contracts/card'
import { sortBacklogSections } from './backlog'

const card = (key: string, status: string, updatedAt: string, rank: number) =>
  ({ key, status, updatedAt, rank, backlogSection: 'ready' }) as CardSummaryResponse
// Stored rank order: CF-10, CF-2, CF-9, CF-1.
const ready = [
  card('CF-10', 'todo', '2026-12-01T10:00:00.000Z', 1),
  card('CF-2', 'in_progress', '2026-12-03T10:00:00.000Z', 2),
  card('CF-9', 'todo', '2026-12-04T10:00:00.000Z', 3),
  card('CF-1', 'in_progress', '2026-12-02T10:00:00.000Z', 4)
]
const keys = (sort: Parameters<typeof sortBacklogSections>[1]) => sortBacklogSections({ ready }, sort).ready!.map(c => c.key)

describe('backlog sort', () => {
  test('manual rank keeps the stored order', () => {
    expect(keys('rank')).toEqual(['CF-10', 'CF-2', 'CF-9', 'CF-1'])
  })

  test('recently updated puts the newest first', () => {
    expect(keys('updated')).toEqual(['CF-9', 'CF-2', 'CF-1', 'CF-10'])
  })

  test('key sorts by number, not as text', () => {
    expect(keys('key')).toEqual(['CF-1', 'CF-2', 'CF-9', 'CF-10'])
  })

  test('status puts in progress first and keeps rank order within a status', () => {
    expect(keys('status')).toEqual(['CF-2', 'CF-1', 'CF-10', 'CF-9'])
  })

  test('never changes the stored order or ranks', () => {
    sortBacklogSections({ ready }, 'key')
    expect(ready.map(c => `${c.key}:${c.rank}`)).toEqual(['CF-10:1', 'CF-2:2', 'CF-9:3', 'CF-1:4'])
  })
})
