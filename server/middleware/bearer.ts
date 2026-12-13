import { defineEventHandler } from 'nuxt/server'
import { apiError } from '#server/utils/api-error'

import { useDatabase } from '#server/database'
import { lookupToken } from '#server/services/tokens/personal-access-tokens'

export default defineEventHandler(async (event) => {
  if (!event.url.pathname.startsWith('/api/v1/')) return

  for (const [name, value] of event.url.searchParams) {
    if (/^(access_token|token|authorization)$/i.test(name) || /cft_[A-Za-z0-9_-]{43}/.test(value)) {
      throw apiError(401, 'Unauthorized')
    }
  }

  const header = event.req.headers.get('authorization')
  if (header === null) return

  // An explicit credential must never fall back to a more privileged session.
  const secret = /^Bearer +([^\s,]+)$/i.exec(header)?.[1]
  const token = secret && await lookupToken(useDatabase(), secret)
  if (!token) throw apiError(401, 'Unauthorized')
  event.context.apiToken = token
})
