import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listStatuses } from '#server/services/projects/list-statuses'
import { reorderStatuses, StatusRuleError } from '#server/services/projects/statuses'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { projectStatusListResponseSchema, statusOrderInputSchema } from '#shared/contracts/status'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const { ids } = await readValidatedBody(event, statusOrderInputSchema)
  const database = useDatabase()
  try {
    if (!await reorderStatuses(database, user.id, projectId.data, ids)) throw apiError(404, 'Project not found')
  } catch (error) {
    if (error instanceof StatusRuleError) throw apiError(422, error.message)
    throw error
  }

  return projectStatusListResponseSchema.parse({ items: await listStatuses(database, projectId.data, user.id) })
})
