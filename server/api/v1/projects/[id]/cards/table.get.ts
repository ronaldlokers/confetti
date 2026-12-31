import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CustomFieldFilterError } from '#server/services/cards/card-filter-sql'
import { visibleBlockers } from '#server/services/cards/card-links'
import { listTableCards, TableCursorError } from '#server/services/cards/list-table-cards'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { tableCardsQuerySchema, tableCardsResponseSchema } from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const query = tableCardsQuerySchema.safeParse(getQuery(event))

  if (!query.success) {
    throw apiError(400, 'Invalid table query')
  }

  let page
  try {
    page = await listTableCards(useDatabase(), projectId.data, user.id, query.data)
  } catch (error) {
    if (error instanceof CustomFieldFilterError || error instanceof TableCursorError) throw apiError(400, error.message)
    throw error
  }

  if (!page) {
    throw apiError(404, 'Project not found')
  }

  return tableCardsResponseSchema.parse({
    nextCursor: page.nextCursor,
    matching: page.matching,
    total: page.total,
    items: page.items.map(card => ({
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
    }))
  })
})
