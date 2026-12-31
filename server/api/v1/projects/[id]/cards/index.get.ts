import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CustomFieldFilterError } from '#server/services/cards/card-filter-sql'
import { visibleBlockers } from '#server/services/cards/card-links'
import { listBacklogCards } from '#server/services/cards/list-backlog-cards'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardListQuerySchema, cardListResponseSchema } from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const query = cardListQuerySchema.safeParse(getQuery(event))

  if (!query.success) {
    throw apiError(400, 'Invalid card list query')
  }

  let cards
  try {
    cards = await listBacklogCards(useDatabase(), projectId.data, user.id, query.data)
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
    hasSubtasks: card.hasSubtasks,
    epic: card.epic,
    labels: card.labels,
    assignees: card.assignees,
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
    updatedAt: card.updatedAt.toISOString(),
    archivedAt: card.archivedAt?.toISOString() ?? null
  })))
})
