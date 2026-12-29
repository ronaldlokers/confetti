import { describe, expect, test } from 'vitest'

import type { CustomFieldResponse } from '#shared/contracts/custom-field'
import { parseFieldFilters } from './card-field-filters'

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const field = (n: number, type: CustomFieldResponse['type'], archived = false): CustomFieldResponse =>
  ({ id: id(n), name: type, type, archived, currency: null, showOnCard: false, options: [{ id: id(9), name: 'One' }] })
const fields = [field(1, 'text'), field(2, 'number'), field(3, 'date'), field(4, 'single_select'), field(5, 'checkbox'), field(6, 'text', true)]

describe('parseFieldFilters', () => {
  test('keeps what the API accepts', () => {
    const entries = [`${id(1)}:contains:a:b`, `${id(2)}:gte:-1.5`, `${id(3)}:lte:2026-12-31`, `${id(4)}:is:${id(9)}`, `${id(5)}:is:false`]
    expect(parseFieldFilters(entries, fields)).toHaveLength(entries.length)
    expect(parseFieldFilters(entries, fields)[0]).toEqual({ fieldId: id(1), op: 'contains', value: 'a:b' })
  })

  test('drops malformed, archived and unknown ones, and values the field does not take', () => {
    expect(parseFieldFilters([
      'nonsense', `${id(6)}:contains:a`, `${id(7)}:contains:a`, `${id(1)}:is:a`, `${id(2)}:gte:1e5`,
      `${id(3)}:gte:tomorrow`, `${id(4)}:is:${id(8)}`, `${id(5)}:is:maybe`
    ], fields)).toEqual([])
  })
})
