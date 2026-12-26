import { createError, defineEventHandler } from 'nuxt/server'

import { auth, oauth } from '~~/lib/auth'

/** Better Auth answers a discovery request by its path, wherever that is, but only /api/auth reaches it by itself. */
export const oauthMetadataHandler = () => defineEventHandler((event) => {
  if (!oauth) throw createError({ statusCode: 404 })
  return auth.handler(event.req)
})
