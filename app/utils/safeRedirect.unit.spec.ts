import { expect, test } from 'vitest'

import { safeRedirect } from './safeRedirect'

test.each([
  ['/join/abc', '/join/abc'],
  ['//evil.example', '/'],
  ['/\\evil.example', '/'],
  ['https://evil.example', '/'],
  [undefined, '/'],
  [['/a', '/b'], '/']
])('safeRedirect(%j) is %s', (value, expected) => {
  expect(safeRedirect(value)).toBe(expected)
})
