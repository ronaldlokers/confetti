import { describe, expect, test } from 'vitest'

import type { CardSummaryResponse } from '#shared/contracts/card'
import { filterBacklogSections, matchesBacklogSearch } from './backlog'

const card = (key: string, title: string, backlogSection: string) => ({ key, title, backlogSection }) as CardSummaryResponse
const sections = {
  ready: [card('CF-12', 'Zebra crossing', 'ready'), card('CF-3', 'Café menu', 'ready'), card('CF-120', 'Alpha', 'ready')],
  inbox: [card('CF-4', 'Nothing here', 'inbox')]
}

describe('backlog search', () => {
  test('matches the key as a substring of the full key', () => {
    expect(filterBacklogSections(sections, 'CF-12').ready!.map(c => c.key)).toEqual(['CF-12', 'CF-120'])
  })

  test('matches the title, ignoring case, surrounding space and diacritics', () => {
    expect(filterBacklogSections(sections, '  CAFE ').ready!.map(c => c.key)).toEqual(['CF-3'])
    expect(matchesBacklogSearch(card('CF-1', 'Cafe', 'x'), 'café')).toBe(true)
  })

  test('an empty or blank term returns everything', () => {
    expect(filterBacklogSections(sections, '')).toBe(sections)
    expect(filterBacklogSections(sections, '   ')).toBe(sections)
  })

  test('keeps the stored order, every section and per-section counts', () => {
    const result = filterBacklogSections(sections, 'a')
    expect(result.ready!.map(c => c.key)).toEqual(['CF-12', 'CF-3', 'CF-120'])
    expect(Object.keys(result)).toEqual(['ready', 'inbox'])
    expect(filterBacklogSections(sections, 'alpha').inbox).toEqual([])
    expect(filterBacklogSections(sections, 'alpha').ready).toHaveLength(1)
  })
})
