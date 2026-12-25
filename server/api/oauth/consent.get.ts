import { eq } from 'drizzle-orm'
import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { oauthClient } from '#server/database/schema/oauth'
import { listConsentProjects } from '#server/services/oauth/connected-apps'
import { readOAuthRequest } from '#server/utils/oauth-request'
import { requireUser } from '#server/utils/require-user'
import { oauthRequestResponseSchema } from '#shared/contracts/oauth-consent'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const { clientId, redirectUri } = await readOAuthRequest(event.url.search.slice(1))
  const [client] = await useDatabase().select({ name: oauthClient.name }).from(oauthClient).where(eq(oauthClient.clientId, clientId))

  // The client id is the address of the app's metadata document, so its host is the one thing an app cannot make up.
  const { host } = new URL(clientId)
  event.res.headers.set('Cache-Control', 'no-store')
  return oauthRequestResponseSchema.parse({
    app: { name: client?.name || host, host },
    redirectUri,
    projects: await listConsentProjects(useDatabase(), user.id, clientId)
  })
})
