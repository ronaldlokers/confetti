import { expect, test } from 'vitest'

import { rangeText } from './custom-field-display'

const t = (key: string, params: Record<string, string>) => `${key.split('.').at(-1)} ${params.value}`

test.each([
  ['number', { from: 5, to: 9 }, '5 – 9'],
  ['number', { from: 0, to: null }, '≥ 0'],
  ['number', { from: null, to: 9 }, '≤ 9'],
  ['currency', { from: '5.00', to: '9.50' }, '€5 – €9.50'],
  ['date', { from: '2027-05-01', to: null }, 'rangeSince May 1, 2027'],
  ['date', { from: null, to: '2027-06-03' }, 'rangeUntil Jun 3, 2027']
] as const)('writes a %s range %o as %s', (rangeOf, value, text) => {
  expect(rangeText(value, { rangeOf, currency: rangeOf === 'currency' ? 'EUR' : null }, 'en-US', t)).toBe(text)
})
