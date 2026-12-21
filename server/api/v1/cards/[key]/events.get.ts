import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listCardEvents } from '#server/services/cards/list-card-events'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))

  if (!key.success) {
    throw apiError(404, 'Card not found')
  }

  const events = await listCardEvents(useDatabase(), key.data, user.id, user.readablePrefixes)
  if (!events) {
    throw apiError(404, 'Card not found')
  }

  return events
})
