import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listCustomFields } from '#server/services/projects/custom-fields'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { customFieldListQuerySchema, customFieldListResponseSchema } from '#shared/contracts/custom-field'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const query = customFieldListQuerySchema.safeParse(getQuery(event))

  if (!query.success) {
    throw apiError(400, 'Invalid custom field query')
  }

  const items = await listCustomFields(useDatabase(), projectId.data, user.id, query.data.archived === 'true')

  if (!items) {
    throw apiError(404, 'Project not found')
  }

  return customFieldListResponseSchema.parse({ items })
})
