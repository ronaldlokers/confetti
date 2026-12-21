import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listStatuses } from '#server/services/projects/list-statuses'
import { deleteStatus, StatusRuleError } from '#server/services/projects/statuses'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { projectStatusListResponseSchema, projectStatusResponseSchema, statusDeleteQuerySchema } from '#shared/contracts/status'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const statusId = projectStatusResponseSchema.shape.id.safeParse(getRouterParam(event, 'statusId'))
  if (!projectId.success || !statusId.success) throw apiError(404, 'Status not found')

  const query = statusDeleteQuerySchema.safeParse(getQuery(event))
  if (!query.success) throw apiError(400, 'Invalid status to move the cards to')

  const database = useDatabase()
  let deleted
  try {
    deleted = await deleteStatus(database, user.id, projectId.data, statusId.data, query.data.moveTo)
  } catch (error) {
    if (error instanceof StatusRuleError) throw apiError(422, error.message)
    throw error
  }
  if (!deleted) throw apiError(404, 'Status not found')

  return projectStatusListResponseSchema.parse({ items: await listStatuses(database, projectId.data, user.id) })
})
