import { expect, test } from 'vitest'

import { avatarGradient, initials } from './initials'

test('takes the first letters of at most two words', () => {
  expect(initials('Ada Activity')).toBe('AA')
  expect(initials('ada')).toBe('A')
  expect(initials('Ada Maria Lovelace')).toBe('AM')
})

test('gives each name a stable gradient, and different names different ones', () => {
  expect(avatarGradient('Ronald Lokers')).toBe('linear-gradient(120deg, #a855ff, #ff8a00)')
  expect(avatarGradient('Ada Activity')).toBe(avatarGradient('Ada Activity'))
  expect(avatarGradient('Ada Activity')).not.toBe(avatarGradient('Ronald Lokers'))
})
