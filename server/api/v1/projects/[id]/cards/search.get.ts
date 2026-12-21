import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { searchCardReferences } from '#server/services/cards/card-references'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardReferenceListResponseSchema, cardSearchQuerySchema } from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const query = cardSearchQuerySchema.safeParse(getQuery(event))
  if (!query.success) throw apiError(400, 'Invalid card search query')

  return cardReferenceListResponseSchema.parse(
    await searchCardReferences(useDatabase(), user.id, projectId.data, query.data.q, query.data.exclude, query.data.links === 'true', user.readableProjectIds)
  )
})
