import {
  createError,
  defineEventHandler,
  getRouterParam,
  readValidatedBody
} from 'nuxt/server'

import { useDatabase } from '#server/database'
import {
  CardNotFoundError,
  CardPositionTargetNotFoundError,
  moveCard
} from '#server/services/cards/move-card'
import { SectionNotFoundError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema, cardResponseSchema, moveCardSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))

  if (!key.success) {
    throw createError({ statusCode: 404, statusMessage: 'Card not found' })
  }

  const input = await readValidatedBody(event, moveCardSchema)
  let moved

  try {
    moved = await moveCard(useDatabase(), user.id, key.data, input)
  } catch (error) {
    if (error instanceof CardNotFoundError) {
      throw createError({ statusCode: 404, statusMessage: error.message })
    }

    if (error instanceof SectionNotFoundError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }

    if (error instanceof CardPositionTargetNotFoundError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }

    throw error
  }

  return cardResponseSchema.parse({
    id: moved.id,
    key: moved.key,
    title: moved.title,
    description: moved.description,
    backlogSection: moved.backlogSection,
    status: moved.status,
    rank: moved.rank,
    createdAt: moved.createdAt.toISOString(),
    updatedAt: moved.updatedAt.toISOString()
  })
})
