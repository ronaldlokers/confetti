import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { getCard } from '#server/services/cards/get-card'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { serializeCardDetail } from '#server/utils/serialize-card-detail'
import { cardKeySchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))

  if (!key.success) {
    throw apiError(404, 'Card not found')
  }

  const card = await getCard(useDatabase(), key.data, user.id)

  if (!card) {
    throw apiError(404, 'Card not found')
  }

  return serializeCardDetail(card, user.readablePrefixes)
})
