import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { ArchivedCardError } from '#server/services/cards/archive-card'
import { setCardWatching } from '#server/services/cards/card-watchers'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { serializeCardDetail } from '#server/utils/serialize-card-detail'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  try {
    return serializeCardDetail(await setCardWatching(useDatabase(), user.id, getRouterParam(event, 'key') ?? '', false), user.readablePrefixes)
  } catch (error) {
    if (error instanceof CardNotFoundError) throw apiError(404, error.message)
    if (error instanceof ArchivedCardError) throw apiError(409, error.message)
    throw error
  }
})
