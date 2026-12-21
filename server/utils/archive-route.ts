import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CardNotArchivableError, setCardArchived } from '#server/services/cards/archive-card'
import { getCard } from '#server/services/cards/get-card'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { serializeCardDetail } from '#server/utils/serialize-card-detail'
import { cardKeySchema } from '#shared/contracts/card'

/** POST archive (on) or restore an issue with its tasks; answers the card. Repeating it changes nothing. */
export function archiveHandler(on: boolean) {
  return defineEventHandler(async (event) => {
    const user = await requireUser(event)
    const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
    if (!key.success) throw apiError(404, 'Card not found')
    try {
      await setCardArchived(useDatabase(), user.id, key.data, on)
    } catch (error) {
      if (error instanceof CardNotFoundError) throw apiError(404, error.message)
      if (error instanceof CardNotArchivableError) throw apiError(422, error.message)
      throw error
    }
    return serializeCardDetail((await getCard(useDatabase(), key.data, user.id))!, user.readablePrefixes)
  })
}
