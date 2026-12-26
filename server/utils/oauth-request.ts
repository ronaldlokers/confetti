import { env } from 'node:process'
import { verifyOAuthQueryParams } from '@better-auth/oauth-provider'
import { createError } from 'nuxt/server'

import { oauth } from '~~/lib/auth'

/** The app and redirect address of a sign-in request. Throws a 400 unless this server signed the query and it has not expired. */
export async function readOAuthRequest(query: string) {
  if (!oauth) throw createError({ statusCode: 404 })
  const params = new URLSearchParams(query)
  const [clientId, redirectUri] = [params.get('client_id'), params.get('redirect_uri')]
  if (!clientId || !redirectUri || !await verifyOAuthQueryParams(query, env.CONFETTI_AUTH_SECRET!)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid sign-in request' })
  }
  return { clientId, redirectUri, origin: oauth.origin }
}
