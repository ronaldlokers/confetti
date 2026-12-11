import { expect, test } from 'vitest'

import { suggestProjectPrefix } from './project-prefix'

test.each([
  ['Confetti docs', 'CD'],
  ['Test', 'TES'],
  ['  Éclair  tracker app ', 'ETA'],
  ['Alpha Beta Gamma Delta Epsilon Zeta', 'ABGD'],
  ['2 fast', ''],
  ['A', ''],
  ['', ''],
  ['日本語', '']
])('suggests a prefix for %j', (name, prefix) => {
  expect(suggestProjectPrefix(name)).toBe(prefix)
})

test('avoids prefixes that are already in use', () => {
  expect(suggestProjectPrefix('Confetti docs', ['cd', 'CD2'])).toBe('CD3')
  expect(suggestProjectPrefix('Alpha Beta Gamma Delta Epsilon', ['ABGD'])).toBe('ABG2')
  expect(suggestProjectPrefix('Confetti docs', ['CD', ...Array.from({ length: 8 }, (_, i) => `CD${i + 2}`)])).toBe('CD10')
  expect(suggestProjectPrefix('Alpha Beta Gamma Delta', ['ABGD', ...Array.from({ length: 8 }, (_, i) => `ABG${i + 2}`)])).toBe('AB10')
})
