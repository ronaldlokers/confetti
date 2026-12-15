import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { LabelNameConflictError, updateLabel } from '#server/services/projects/labels'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { labelResponseSchema, labelUpdateInputSchema } from '#shared/contracts/label'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const labelId = labelResponseSchema.shape.id.safeParse(getRouterParam(event, 'labelId'))

  if (!projectId.success || !labelId.success) {
    throw apiError(404, 'Label not found')
  }

  const input = await readValidatedBody(event, labelUpdateInputSchema)
  let updated

  try {
    updated = await updateLabel(useDatabase(), user.id, projectId.data, labelId.data, input)
  } catch (error) {
    if (error instanceof LabelNameConflictError) {
      throw apiError(409, error.message)
    }
    throw error
  }

  if (!updated) {
    throw apiError(404, 'Label not found')
  }

  return labelResponseSchema.parse(updated)
})
