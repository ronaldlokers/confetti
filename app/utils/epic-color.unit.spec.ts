import { describe, expect, test } from 'vitest'

import { EPIC_COLORS, epicColor } from './epic-color'

describe('epicColor', () => {
  test('maps the epic number modulo the palette', () => {
    expect(epicColor('CF-10')).toBe(EPIC_COLORS[0])
    expect(epicColor('CF-3')).toBe(EPIC_COLORS[3])
    expect(epicColor('CF-13')).toBe(EPIC_COLORS[3])
    expect(epicColor('CF-3')).toBe('var(--swatch-purple)')
    expect(epicColor('CF-3')).toBe(epicColor('XY-3'))
  })

  test('spreads consecutive epics across the whole palette', () => {
    const colors = new Set(Array.from({ length: 10 }, (_, index) => epicColor(`CF-${index + 1}`)))
    expect(colors.size).toBe(10)
  })
})
