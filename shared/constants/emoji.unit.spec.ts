import { expect, test } from 'vitest'

import { EMOJI_GROUPS, QUICK_REACTIONS, REACTION_EMOJI } from './emoji'

test('allows every quick reaction and the picker\'s groups, not flags', () => {
  for (const emoji of QUICK_REACTIONS) expect(REACTION_EMOJI.has(emoji)).toBe(true)
  expect(EMOJI_GROUPS).toHaveLength(8)
  expect(REACTION_EMOJI.has('🇳🇱')).toBe(false)
  expect(REACTION_EMOJI.has('a')).toBe(false)
})
