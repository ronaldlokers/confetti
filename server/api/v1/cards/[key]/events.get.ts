import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listCardEvents } from '#server/services/cards/list-card-events'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))

  if (!key.success) {
    throw createError({ status: 404, statusMessage: 'Card not found' })
  }

  const events = await listCardEvents(useDatabase(), key.data, user.id)
  if (!events) {
    throw createError({ status: 404, statusMessage: 'Card not found' })
  }

  return events
})
