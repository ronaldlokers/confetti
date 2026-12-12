import { describe, expect, test } from 'vitest'

import type { CardSummaryResponse } from '#shared/contracts/card'
import { applyCardMove, boundaryPreview, stepCardMove } from './backlog'

const cards = [
  { key: 'CF-1', backlogSection: 'ready', rank: 1 },
  { key: 'CF-2', backlogSection: 'refined', rank: 2 },
  { key: 'CF-3', backlogSection: 'inbox', rank: 3 }
] as CardSummaryResponse[]

const order = ['ready', 'refined', 'inbox']

describe('backlog helpers', () => {
  test('finds every card crossed while dragging a boundary', () => {
    const rows = new Map([
      ['CF-2', 100],
      ['CF-3', 200]
    ])
    const preview = boundaryPreview(
      cards,
      order,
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
      order,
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

  test('steps a card within its section and across the neighbouring boundary', () => {
    const list = [
      { key: 'CF-1', backlogSection: 'ready' },
      { key: 'CF-2', backlogSection: 'ready' },
      { key: 'CF-3', backlogSection: 'refined' }
    ] as CardSummaryResponse[]

    expect(stepCardMove(list, order, 'CF-2', -1)).toEqual({ backlogSection: 'ready', beforeCardKey: 'CF-1' })
    expect(stepCardMove(list, order, 'CF-1', 1)).toEqual({ backlogSection: 'ready', beforeCardKey: null })
    expect(stepCardMove(list, order, 'CF-2', 1)).toEqual({ backlogSection: 'refined', beforeCardKey: 'CF-3' })
    expect(stepCardMove(list, order, 'CF-3', -1)).toEqual({ backlogSection: 'ready', beforeCardKey: null })
    expect(stepCardMove(list, order, 'CF-1', -1)).toBeUndefined()
    expect(stepCardMove(list, order, 'CF-3', 1)).toEqual({ backlogSection: 'inbox', beforeCardKey: null })
    expect(stepCardMove([{ key: 'CF-9', backlogSection: 'inbox' }] as CardSummaryResponse[], order, 'CF-9', 1)).toBeUndefined()
  })

  test('applies a card move to the flat list', () => {
    const moved = applyCardMove(cards, 'CF-3', { backlogSection: 'ready', beforeCardKey: 'CF-1' })

    expect(moved.map(card => [card.key, card.backlogSection])).toEqual([
      ['CF-3', 'ready'],
      ['CF-1', 'ready'],
      ['CF-2', 'refined']
    ])
    expect(applyCardMove(cards, 'CF-1', { backlogSection: 'ready', beforeCardKey: null })).toHaveLength(3)
  })

  test('steps and previews across any number of stored sections', () => {
    const sprint = '4a1f1c0e-6c1e-4a2f-9a55-0d3f1d6f7a10'
    const stored = ['ready', sprint, 'refined', 'inbox']
    const list = [
      { key: 'CF-1', backlogSection: 'ready' },
      { key: 'CF-2', backlogSection: sprint },
      { key: 'CF-3', backlogSection: 'refined' }
    ] as CardSummaryResponse[]

    expect(stepCardMove(list, stored, 'CF-1', 1)).toEqual({ backlogSection: sprint, beforeCardKey: 'CF-2' })
    expect(stepCardMove(list, stored, 'CF-3', -1)).toEqual({ backlogSection: sprint, beforeCardKey: null })
    expect(stepCardMove(list, stored, 'CF-2', 1)).toEqual({ backlogSection: 'refined', beforeCardKey: 'CF-3' })

    const rows = new Map([['CF-2', 100], ['CF-3', 200]])
    const preview = boundaryPreview(
      list,
      stored,
      'ready',
      sprint,
      true,
      150,
      key => rows.has(key)
        ? { offsetHeight: 40, getBoundingClientRect: () => ({ top: rows.get(key)! }) } as unknown as HTMLElement
        : null
    )

    expect(preview).toEqual({ previewSection: sprint, cardKeys: ['CF-2'], movingDown: true })
  })
})
