import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listCustomFields } from '#server/services/projects/custom-fields'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { customFieldListResponseSchema } from '#shared/contracts/custom-field'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const items = await listCustomFields(useDatabase(), projectId.data, user.id)

  if (!items) {
    throw apiError(404, 'Project not found')
  }

  return customFieldListResponseSchema.parse({ items })
})
