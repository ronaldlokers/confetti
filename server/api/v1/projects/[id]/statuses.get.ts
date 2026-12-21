import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listStatuses } from '#server/services/projects/list-statuses'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { projectStatusListResponseSchema } from '#shared/contracts/status'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const items = await listStatuses(useDatabase(), projectId.data, user.id)
  if (!items) throw apiError(404, 'Project not found')

  return projectStatusListResponseSchema.parse({ items })
})
