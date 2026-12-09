import { describe, expect, test } from 'vitest'

import type { CardSummaryResponse } from '#shared/contracts/card'
import { boundaryPreview, previewBoundaryMove } from './backlog'

const cards = [
  { key: 'CF-1', backlogSection: 'ready', rank: 1 },
  { key: 'CF-2', backlogSection: 'refined', rank: 2 },
  { key: 'CF-3', backlogSection: 'inbox', rank: 3 }
] as CardSummaryResponse[]

describe('backlog helpers', () => {
  test('previews moving cards across a boundary in display order', () => {
    const preview = previewBoundaryMove(cards, 'inbox', 'ready', ['CF-3'])

    expect(preview.map(card => [card.key, card.backlogSection])).toEqual([
      ['CF-1', 'ready'],
      ['CF-3', 'ready'],
      ['CF-2', 'refined']
    ])
  })

  test('finds every card crossed while dragging a boundary', () => {
    const rows = new Map([
      ['CF-2', 100],
      ['CF-3', 200]
    ])
    const preview = boundaryPreview(
      cards,
      'ready',
      'refined',
      true,
      250,
      key => rows.has(key)
        ? { offsetHeight: 40, getBoundingClientRect: () => ({ top: rows.get(key)! }) } as unknown as HTMLElement
        : null
    )

    expect(preview).toEqual({
      previewSection: 'inbox',
      cardKeys: ['CF-2', 'CF-3'],
      movingDown: true
    })
  })

  test('finds the trailing cards when dragging a boundary upward', () => {
    const upCards = [
      { key: 'CF-1', backlogSection: 'ready', rank: 1 },
      { key: 'CF-2', backlogSection: 'ready', rank: 2 },
      { key: 'CF-3', backlogSection: 'refined', rank: 3 }
    ] as CardSummaryResponse[]
    const rows = new Map([
      ['CF-1', 100],
      ['CF-2', 200]
    ])
    const preview = boundaryPreview(
      upCards,
      'ready',
      'refined',
      false,
      150,
      key => rows.has(key)
        ? { offsetHeight: 40, getBoundingClientRect: () => ({ top: rows.get(key)! }) } as unknown as HTMLElement
        : null
    )

    expect(preview).toEqual({
      previewSection: 'ready',
      cardKeys: ['CF-2'],
      movingDown: false
    })
  })
})
