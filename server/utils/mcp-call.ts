import { randomUUID } from 'node:crypto'

import type { ApiToken } from '#server/services/tokens/personal-access-tokens'

/** Identifies the REST request a tool call makes for someone who signed in with OAuth. */
export const mcpCallHeader = 'x-confetti-mcp-call'

// In memory, because the request it is for runs in this same process.
const calls = new Map<string, ApiToken>()

export function issueCallKey(token: ApiToken) {
  const key = randomUUID()
  calls.set(key, token)
  return key
}

/** Whom the key is for. A key works once, so one that leaks is worth nothing. */
export function takeCallKey(key: string) {
  const token = calls.get(key)
  calls.delete(key)
  return token
}
