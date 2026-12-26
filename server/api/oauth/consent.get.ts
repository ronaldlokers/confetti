import { and, eq } from 'drizzle-orm'
import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { connectedApp } from '#server/database/schema/connected-app'
import { oauthClient } from '#server/database/schema/oauth'
import { appIdentity, listConsentProjects } from '#server/services/oauth/connected-apps'
import { readOAuthRequest } from '#server/utils/oauth-request'
import { requireUser } from '#server/utils/require-user'
import { oauthRequestResponseSchema } from '#shared/contracts/oauth-consent'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const { clientId, redirectUri } = await readOAuthRequest(event.url.search.slice(1))
  const [client] = await useDatabase().select({ name: oauthClient.name, canCreateProjects: connectedApp.canCreateProjects }).from(oauthClient)
    .leftJoin(connectedApp, and(eq(connectedApp.clientId, oauthClient.clientId), eq(connectedApp.userId, user.id)))
    .where(eq(oauthClient.clientId, clientId))

  event.res.headers.set('Cache-Control', 'no-store')
  return oauthRequestResponseSchema.parse({
    app: appIdentity(clientId, client?.name),
    redirectUri,
    canCreateProjects: client?.canCreateProjects ?? false,
    projects: await listConsentProjects(useDatabase(), user.id, clientId)
  })
})
