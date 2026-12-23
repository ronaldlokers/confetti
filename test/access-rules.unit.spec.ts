import { readdirSync } from 'node:fs'

import { expect, test } from 'vitest'

import { accessRules } from '~~/test/access-rules'

// A handler is every .ts file under server/api that is not a spec.
const handlers = readdirSync('server/api', { recursive: true, encoding: 'utf8' })
  .filter(file => file.endsWith('.ts') && !file.endsWith('.spec.ts'))

test('every API handler has an access rule in test/access-rules.ts, and every rule has a handler', () => {
  expect(Object.keys(accessRules).sort()).toEqual(handlers.sort())
})
