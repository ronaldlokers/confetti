import { describe, expect, test } from 'vitest'

import { keepInPlace } from './keep-in-place'

const rows = (...keys: string[]) => keys.map(key => ({ key }))

describe('keepInPlace', () => {
  test('a kept row stays at its index, whether it moved or dropped out', () => {
    expect(keepInPlace(rows('a', 'b', 'c'), rows('b', 'c', 'a'), new Set(['a']))).toEqual(rows('a', 'b', 'c'))
    expect(keepInPlace(rows('a', 'b', 'c'), rows('a', 'c'), new Set(['b']))).toEqual(rows('a', 'b', 'c'))
  })

  test('other rows follow the fresh order, and a kept row takes its fresh values', () => {
    const fresh = [{ key: 'c', n: 2 }, { key: 'b', n: 2 }, { key: 'a', n: 2 }]
    expect(keepInPlace([{ key: 'a', n: 1 }, { key: 'b', n: 1 }, { key: 'c', n: 1 }], fresh, new Set(['b'])))
      .toEqual([{ key: 'c', n: 2 }, { key: 'b', n: 2 }, { key: 'a', n: 2 }])
  })
})
