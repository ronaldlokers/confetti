import {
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
import { apiError } from '#server/utils/api-error'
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
    throw apiError(404, 'Project not found')
  }

  const input = await readValidatedBody(event, moveBacklogCardsSchema)
  let movedCards

  try {
    movedCards = await moveBacklogCards(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof BacklogCardsNotFoundError) {
      throw apiError(404, error.message)
    }

    if (error instanceof SectionNotFoundError) {
      throw apiError(422, error.message)
    }

    if (error instanceof BacklogCardsConflictError) {
      throw apiError(409, error.message)
    }

    throw error
  }

  return moveBacklogCardsResponseSchema.parse({
    cards: movedCards.map(card => ({
      id: card.id,
      key: card.key,
      estimate: card.estimate,
      dueDate: card.dueDate,
      priority: card.priority,
      issueKind: card.issueKind,
      cardType: card.cardType,
      title: card.title,
      backlogSection: card.backlogSection,
      status: card.status,
      statusId: card.statusId,
      statusName: card.statusName,
      rank: card.rank,
      createdAt: card.createdAt.toISOString(),
      updatedAt: card.updatedAt.toISOString()
    }))
  })
})
