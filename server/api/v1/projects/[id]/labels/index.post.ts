import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { createLabel, LabelNameConflictError } from '#server/services/projects/labels'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { labelCreateInputSchema, labelResponseSchema } from '#shared/contracts/label'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const input = await readValidatedBody(event, labelCreateInputSchema)
  let created

  try {
    created = await createLabel(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof LabelNameConflictError) {
      throw apiError(409, error.message)
    }
    throw error
  }

  if (!created) {
    throw apiError(404, 'Project not found')
  }

  setResponseStatus(event, 201)

  return labelResponseSchema.parse(created)
})
