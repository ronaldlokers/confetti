import { expect, test } from 'vitest'

import { fromRangeLiteral, toRangeLiteral } from './range-literal'

test('writes both ends inclusive and leaves an open end out', () => {
  expect(toRangeLiteral({ from: 1, to: null })).toBe('[1,]')
  expect(toRangeLiteral({ from: null, to: '9.50' })).toBe('[,9.50]')
})

test.each([
  ['[1,5]', 'number', { from: 1, to: 5 }],
  ['[0,)', 'number', { from: 0, to: null }],
  ['(,4250.50]', 'currency', { from: null, to: '4250.50' }],
  // PostgreSQL gives a date range's end back as the day after.
  ['[2027-02-27,2027-03-01)', 'date', { from: '2027-02-27', to: '2027-02-28' }],
  ['[2027-02-27,)', 'date', { from: '2027-02-27', to: null }]
] as const)('reads %s as a %s range', (literal, rangeOf, value) => {
  expect(fromRangeLiteral(literal, rangeOf)).toEqual(value)
})
