import { createError, defineEventHandler, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { saveConnectedApp } from '#server/services/oauth/connected-apps'
import { readOAuthRequest } from '#server/utils/oauth-request'
import { requireUser } from '#server/utils/require-user'
import { oauthDecisionResponseSchema, oauthDecisionSchema } from '#shared/contracts/oauth-consent'
import { auth } from '~~/lib/auth'

export default defineEventHandler(async (event) => {
  // First, so that a session due for renewal is renewed here and not halfway through the answer below.
  const user = await requireUser(event, 'session')
  const input = await readValidatedBody(event, oauthDecisionSchema)
  const { clientId, origin } = await readOAuthRequest(input.query)
  // Another site must never be able to answer for the person.
  if (event.req.headers.get('origin') !== origin) throw createError({ statusCode: 403, statusMessage: 'Forbidden' })

  // Stored before the app gets its code, so the first call of the app already has its access.
  if (input.accept && !await saveConnectedApp(useDatabase(), user.id, clientId, input.projects, input.canCreateProjects)) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }
  const result = await auth.api.oauth2Consent({ headers: event.req.headers, body: { accept: input.accept, oauth_query: input.query } })
  return oauthDecisionResponseSchema.parse(result)
})
