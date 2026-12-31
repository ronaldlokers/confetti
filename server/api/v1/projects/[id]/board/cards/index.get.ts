import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CustomFieldFilterError } from '#server/services/cards/card-filter-sql'
import { visibleBlockers } from '#server/services/cards/card-links'
import { listBoardCards } from '#server/services/cards/list-board-cards'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { boardCardsQuerySchema, cardListResponseSchema } from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const query = boardCardsQuerySchema.safeParse(getQuery(event))

  if (!query.success) {
    throw apiError(400, 'Invalid board query')
  }

  let cards
  try {
    cards = await listBoardCards(useDatabase(), projectId.data, user.id, query.data.done, undefined, query.data)
  } catch (error) {
    if (error instanceof CustomFieldFilterError) throw apiError(400, error.message)
    throw error
  }

  if (!cards) {
    throw apiError(404, 'Project not found')
  }

  return cardListResponseSchema.parse(cards.map(card => ({
    id: card.id,
    key: card.key,
    epic: card.epic,
    labels: card.labels,
    assignees: card.assignees,
    customFields: card.customFields,
    blockers: visibleBlockers(card, user.readablePrefixes).blockers,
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
  })))
})
