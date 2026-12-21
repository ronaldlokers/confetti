import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { StatusNameConflictError, StatusRuleError, updateStatus } from '#server/services/projects/statuses'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { projectStatusResponseSchema, statusUpdateInputSchema } from '#shared/contracts/status'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const statusId = projectStatusResponseSchema.shape.id.safeParse(getRouterParam(event, 'statusId'))
  if (!projectId.success || !statusId.success) throw apiError(404, 'Status not found')

  const input = await readValidatedBody(event, statusUpdateInputSchema)
  let updated
  try {
    updated = await updateStatus(useDatabase(), user.id, projectId.data, statusId.data, input)
  } catch (error) {
    if (error instanceof StatusNameConflictError) throw apiError(409, error.message)
    if (error instanceof StatusRuleError) throw apiError(422, error.message)
    throw error
  }
  if (!updated) throw apiError(404, 'Status not found')

  return projectStatusResponseSchema.parse(updated)
})
