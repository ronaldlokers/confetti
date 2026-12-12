import {
  createError,
  defineEventHandler,
  getRouterParam,
  readValidatedBody
} from 'nuxt/server'

import { useDatabase } from '#server/database'
import {
  BacklogCardsConflictError,
  BacklogCardsNotFoundError,
  moveBacklogCards
} from '#server/services/cards/move-backlog-cards'
import { SectionNotFoundError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import {
  moveBacklogCardsResponseSchema,
  moveBacklogCardsSchema
} from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const input = await readValidatedBody(event, moveBacklogCardsSchema)
  let movedCards

  try {
    movedCards = await moveBacklogCards(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof BacklogCardsNotFoundError) {
      throw createError({ statusCode: 404, statusMessage: error.message })
    }

    if (error instanceof SectionNotFoundError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }

    if (error instanceof BacklogCardsConflictError) {
      throw createError({ statusCode: 409, statusMessage: error.message })
    }

    throw error
  }

  return moveBacklogCardsResponseSchema.parse({
    cards: movedCards.map(card => ({
      id: card.id,
      key: card.key,
      title: card.title,
      backlogSection: card.backlogSection,
      status: card.status,
      rank: card.rank,
      createdAt: card.createdAt.toISOString(),
      updatedAt: card.updatedAt.toISOString()
    }))
  })
})
