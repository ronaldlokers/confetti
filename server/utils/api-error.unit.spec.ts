import { expect, test } from 'vitest'

import { apiErrorBody } from './api-error'

test('only returns field paths from validation failures', () => {
  const issues = [{ path: ['items', 0, 'name'], input: 'private value', message: 'raw error' }]
  expect(apiErrorBody(400, { issues })).toEqual({
    error: { code: 'validation', message: 'Validation failed', details: [{ path: ['items', 0, 'name'] }] }
  })
})

test('never publishes server error data even when it resembles a public error', () => {
  const data = { error: { code: 'internal_error', message: 'private database error' } }
  expect(apiErrorBody(500, data)).toEqual({ error: { code: 'internal_error', message: 'Request failed' } })
})
