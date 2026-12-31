import {
  defineEventHandler,
  getRouterParam,
  readValidatedBody
} from 'nuxt/server'

import { useDatabase } from '#server/database'
import { LinkError } from '#server/services/cards/card-links'
import { ArchivedCardError } from '#server/services/cards/archive-card'
import {
  CardNotFoundError,
  CardPositionTargetNotFoundError,
  moveCard
} from '#server/services/cards/move-card'
import { SectionNotFoundError } from '#server/services/projects/sections'
import { StatusNotFoundError } from '#server/services/cards/card-status'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema, cardResponseSchema, moveCardSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))

  if (!key.success) {
    throw apiError(404, 'Card not found')
  }

  const input = await readValidatedBody(event, moveCardSchema)
  let moved

  try {
    moved = await moveCard(useDatabase(), user.id, key.data, input)
  } catch (error) {
    if (error instanceof CardNotFoundError) {
      throw apiError(404, error.message)
    }

    if (error instanceof SectionNotFoundError || error instanceof StatusNotFoundError) {
      throw apiError(422, error.message)
    }

    if (error instanceof CardPositionTargetNotFoundError) {
      throw apiError(422, error.message)
    }

    if (error instanceof LinkError) throw apiError(error.status, error.message)
    if (error instanceof ArchivedCardError) throw apiError(409, error.message)
    throw error
  }

  return cardResponseSchema.parse({
    id: moved.id,
    key: moved.key,
    estimate: moved.estimate,
    dueDate: moved.dueDate,
    priority: moved.priority,
    issueKind: moved.issueKind,
    cardType: moved.cardType,
    title: moved.title,
    description: moved.description,
    backlogSection: moved.backlogSection,
    status: moved.status,
    statusId: moved.statusId,
    statusName: moved.statusName,
    rank: moved.rank,
    createdAt: moved.createdAt.toISOString(),
    updatedAt: moved.updatedAt.toISOString()
  })
})
