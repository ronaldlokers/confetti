import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listProjectCardTypes } from '#server/services/projects/card-types'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardTypeListQuerySchema, cardTypeListResponseSchema } from '#shared/contracts/card-type'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const query = cardTypeListQuerySchema.safeParse(getQuery(event))
  if (!query.success) throw apiError(400, 'Invalid card type query')

  const items = await listProjectCardTypes(useDatabase(), projectId.data, user.id, query.data.archived === 'true')
  if (!items) throw apiError(404, 'Project not found')

  return cardTypeListResponseSchema.parse({ items })
})
