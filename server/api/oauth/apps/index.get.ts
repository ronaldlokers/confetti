import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listConnectedApps } from '#server/services/oauth/connected-apps'
import { requireUser } from '#server/utils/require-user'
import { oauth } from '~~/lib/auth'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  event.res.headers.set('Cache-Control', 'no-store')
  // Without an address apps cannot sign in here, but earlier connections can still be revoked.
  return { address: oauth?.resource ?? null, apps: await listConnectedApps(useDatabase(), user.id) }
})
