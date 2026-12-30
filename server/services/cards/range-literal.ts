import type { RangeValue } from '#shared/contracts/custom-field'

/** The range column literal of a value, both ends included; an open end is left out. */
export const toRangeLiteral = ({ from, to }: RangeValue) => `[${from ?? ''},${to ?? ''}]`

const dayBefore = (date: string) => new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10)

/**
 * A stored range literal as its value. PostgreSQL gives a date range's end back as the day after (`[a,b+1)`), so it
 * comes off again; a number range keeps its inclusive end. Number ends are numbers, amounts and dates strings.
 */
export function fromRangeLiteral(literal: string, rangeOf: 'date' | 'number' | 'currency'): RangeValue {
  const [from, to] = literal.slice(1, -1).split(',') as [string, string]
  const end = (text: string) => text === '' ? null : rangeOf === 'number' ? Number(text) : text
  return { from: end(from), to: end(rangeOf === 'date' && to && literal.endsWith(')') ? dayBefore(to) : to) }
}
