import { expect, test } from 'vitest'

import { issueCallKey, takeCallKey } from './mcp-call'

test('a key works once', () => {
  const token = { id: 'app', kind: 'token' as const, canCreateProjects: false, ownerId: 'person', projects: [] }
  const key = issueCallKey(token)
  expect(takeCallKey(key)).toBe(token)
  expect(takeCallKey(key)).toBeUndefined()
  expect(takeCallKey('made-up')).toBeUndefined()
})
