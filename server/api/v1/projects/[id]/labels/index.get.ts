import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listLabels } from '#server/services/projects/labels'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { labelListQuerySchema, labelListResponseSchema } from '#shared/contracts/label'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const query = labelListQuerySchema.safeParse(getQuery(event))

  if (!query.success) {
    throw apiError(400, 'Invalid label query')
  }

  const items = await listLabels(useDatabase(), projectId.data, user.id, query.data.archived === 'true')

  if (!items) {
    throw apiError(404, 'Project not found')
  }

  return labelListResponseSchema.parse({ items })
})
