import {
  createError,
  defineEventHandler,
  getRouterParam,
  readValidatedBody
} from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CardNotFoundError, EpicStatusUpdateError, updateCard } from '#server/services/cards/update-card'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema, cardResponseSchema, updateCardSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))

  if (!key.success) {
    throw createError({ statusCode: 404, statusMessage: 'Card not found' })
  }

  const input = await readValidatedBody(event, updateCardSchema)
  let updated

  try {
    updated = await updateCard(useDatabase(), user.id, key.data, input)
  } catch (error) {
    if (error instanceof CardNotFoundError) {
      throw createError({ statusCode: 404, statusMessage: error.message })
    }

    if (error instanceof EpicStatusUpdateError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }

    throw error
  }

  return cardResponseSchema.parse({
    ...updated,
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString()
  })
})
