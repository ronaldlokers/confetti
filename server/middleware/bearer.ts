import { defineEventHandler } from 'nuxt/server'
import { apiError, isApiPath } from '#server/utils/api-error'

import { useDatabase } from '#server/database'
import { lookupToken } from '#server/services/tokens/personal-access-tokens'
import { mcpCallHeader, takeCallKey } from '#server/utils/mcp-call'
import { lookupOAuthAccess } from '#server/utils/oauth-access'

export default defineEventHandler(async (event) => {
  if (!isApiPath(event.url.pathname)) return

  // A tool call of the MCP server. Taken before anything can refuse the request, so that no key stays behind.
  const callKey = event.req.headers.get(mcpCallHeader)
  const caller = callKey === null ? undefined : takeCallKey(callKey)
  if (callKey !== null && !caller) throw apiError(401, 'Unauthorized')

  for (const [name, value] of event.url.searchParams) {
    if (/^(access_token|token|authorization)$/i.test(name) || /cft_[A-Za-z0-9_-]{43}/.test(value)) {
      throw apiError(401, 'Unauthorized')
    }
  }

  if (caller) {
    event.context.apiToken = caller
    return
  }

  const header = event.req.headers.get('authorization')
  if (header === null) return

  // An explicit credential must never fall back to a more privileged session.
  const secret = /^Bearer +([^\s,]+)$/i.exec(header)?.[1]
  // An OAuth token is for the MCP server only: the REST API does not even look at it.
  const oauth = !!secret && !secret.startsWith('cft_') && !event.url.pathname.startsWith('/api/')
  const token = oauth ? await lookupOAuthAccess(event.req) : secret && await lookupToken(useDatabase(), secret)
  if (!token) throw apiError(401, 'Unauthorized')
  event.context.apiToken = token
  event.context.signedInWithOAuth = oauth
})
