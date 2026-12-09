import { createError, defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CardEpicValidationError, updateCardEpic } from '#server/services/cards/update-card-epic'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { requireUser } from '#server/utils/require-user'
import { serializeCardDetail } from '#server/utils/serialize-card-detail'
import { cardKeySchema, updateCardEpicSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  if (!key.success) throw createError({ statusCode: 404, statusMessage: 'Card not found' })

  const input = await readValidatedBody(event, updateCardEpicSchema)
  try {
    return serializeCardDetail(await updateCardEpic(useDatabase(), user.id, key.data, input))
  } catch (error) {
    if (error instanceof CardNotFoundError) {
      throw createError({ statusCode: 404, statusMessage: error.message })
    }
    if (error instanceof CardEpicValidationError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }
    throw error
  }
})
