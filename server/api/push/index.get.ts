import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listSubscriptions, vapidKeys } from '#server/services/push/subscriptions'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  event.res.headers.set('Cache-Control', 'no-store')
  const { publicKey } = await vapidKeys(useDatabase())
  return { publicKey, devices: await listSubscriptions(useDatabase(), user.id) }
})
