import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import { removeSubscription } from '#server/services/push/subscriptions'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const id = z.uuid().safeParse(getRouterParam(event, 'id'))
  if (!id.success || !await removeSubscription(useDatabase(), user.id, id.data)) {
    throw createError({ statusCode: 404, statusMessage: 'Device not found' })
  }
})
