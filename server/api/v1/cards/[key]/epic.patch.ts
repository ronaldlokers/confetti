import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { ArchivedCardError } from '#server/services/cards/archive-card'
import { CardParentError } from '#server/services/cards/card-type'
import { CardEpicValidationError, updateCardEpic } from '#server/services/cards/update-card-epic'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { serializeCardDetail } from '#server/utils/serialize-card-detail'
import { cardKeySchema, updateCardEpicSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  if (!key.success) throw apiError(404, 'Card not found')

  const input = await readValidatedBody(event, updateCardEpicSchema)
  try {
    return serializeCardDetail(await updateCardEpic(useDatabase(), user.id, key.data, input), user.readablePrefixes)
  } catch (error) {
    if (error instanceof CardNotFoundError) {
      throw apiError(404, error.message)
    }
    if (error instanceof CardEpicValidationError || error instanceof CardParentError) {
      throw apiError(422, error.message)
    }
    if (error instanceof ArchivedCardError) throw apiError(409, error.message)
    throw error
  }
})
