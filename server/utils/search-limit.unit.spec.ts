import { expect, test } from 'vitest'

import { limitPeopleSearches } from './search-limit'

test('refuses the 31st search within a minute, per person, and lets searching resume later', () => {
  const start = 1_000_000
  for (let count = 0; count < 30; count++) limitPeopleSearches('limit-user', start + count)
  expect(() => limitPeopleSearches('limit-user', start + 31)).toThrowError(expect.objectContaining({ statusCode: 429 }))
  expect(() => limitPeopleSearches('other-user', start + 31)).not.toThrow()
  expect(() => limitPeopleSearches('limit-user', start + 61_000)).not.toThrow()
})
