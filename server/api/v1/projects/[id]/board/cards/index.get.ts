import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listBoardCards } from '#server/services/cards/list-board-cards'
import { requireUser } from '#server/utils/require-user'
import { cardListResponseSchema } from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const cards = await listBoardCards(useDatabase(), projectId.data, user.id)

  if (!cards) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  return cardListResponseSchema.parse(cards.map(card => ({
    id: card.id,
    key: card.key,
    epic: card.epic,
    title: card.title,
    backlogSection: card.backlogSection,
    status: card.status,
    rank: card.rank,
    createdAt: card.createdAt.toISOString(),
    updatedAt: card.updatedAt.toISOString()
  })))
})
