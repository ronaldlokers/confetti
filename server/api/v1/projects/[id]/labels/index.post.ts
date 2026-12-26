import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { createLabel, LabelNameConflictError } from '#server/services/projects/labels'
import { apiError } from '#server/utils/api-error'
import { createOnce } from '#server/utils/create-once'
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

  try {
    const response = await createOnce(event, user.id, { id: projectId.data }, input, async (database) => {
      const created = await createLabel(database, user.id, projectId.data, input)
      // Thrown inside, so the key stays unused.
      if (!created) throw apiError(404, 'Project not found')
      return labelResponseSchema.parse(created)
    })
    setResponseStatus(event, 201)
    return response
  } catch (error) {
    if (error instanceof LabelNameConflictError) {
      throw apiError(409, error.message)
    }
    throw error
  }
})
