import { expect, test } from 'vitest'

import { avatarColor, initials } from './initials'

test('takes the first letters of at most two words', () => {
  expect(initials('Ada Activity')).toBe('AA')
  expect(initials('ada')).toBe('A')
  expect(initials('Ada Maria Lovelace')).toBe('AM')
})

test('gives each name a stable colour, and different names different ones', () => {
  expect(avatarColor('Ronald Lokers')).toBe('var(--avatar-5)')
  expect(avatarColor('Ada Activity')).toBe(avatarColor('Ada Activity'))
  expect(avatarColor('Ada Activity')).not.toBe(avatarColor('Ronald Lokers'))
})
