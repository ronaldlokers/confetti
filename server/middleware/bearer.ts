import { createError, defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { lookupToken } from '#server/services/tokens/personal-access-tokens'

export default defineEventHandler(async (event) => {
  if (!event.url.pathname.startsWith('/api/v1/')) return

  for (const [name, value] of event.url.searchParams) {
    if (/^(access_token|token|authorization)$/i.test(name) || /cft_[A-Za-z0-9_-]{43}/.test(value)) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }
  }

  const header = event.req.headers.get('authorization')
  if (header === null) return

  // An explicit credential must never fall back to a more privileged session.
  const secret = /^Bearer +([^\s,]+)$/i.exec(header)?.[1]
  const token = secret && await lookupToken(useDatabase(), secret)
  if (!token) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  event.context.apiToken = token
})
