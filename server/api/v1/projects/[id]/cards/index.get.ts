import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listBacklogCards } from '#server/services/cards/list-backlog-cards'
import { requireUser } from '#server/utils/require-user'
import { cardListResponseSchema } from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const cards = await listBacklogCards(useDatabase(), projectId.data, user.id)

  if (!cards) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  return cardListResponseSchema.parse(cards.map(card => ({
    id: card.id,
    key: card.key,
    hasSubtasks: card.hasSubtasks,
    epic: card.epic,
    title: card.title,
    backlogSection: card.backlogSection,
    status: card.status,
    rank: card.rank,
    createdAt: card.createdAt.toISOString(),
    updatedAt: card.updatedAt.toISOString()
  })))
})
