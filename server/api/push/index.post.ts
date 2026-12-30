import { defineEventHandler, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { saveSubscription } from '#server/services/push/subscriptions'
import { requireUser } from '#server/utils/require-user'
import { pushSubscriptionSchema } from '#shared/contracts/push'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const input = await readValidatedBody(event, pushSubscriptionSchema)
  await saveSubscription(useDatabase(), user.id, input, event.req.headers.get('user-agent') ?? '')
  return { ok: true }
})
