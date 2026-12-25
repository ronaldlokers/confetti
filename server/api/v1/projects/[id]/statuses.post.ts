import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { createStatus, StatusNameConflictError } from '#server/services/projects/statuses'
import { apiError } from '#server/utils/api-error'
import { createOnce } from '#server/utils/create-once'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { projectStatusResponseSchema, statusCreateInputSchema } from '#shared/contracts/status'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const input = await readValidatedBody(event, statusCreateInputSchema)

  try {
    const response = await createOnce(event, user.id, { id: projectId.data }, input, async (database) => {
      const created = await createStatus(database, user.id, projectId.data, input)
      // Thrown inside, so the key stays unused.
      if (!created) throw apiError(404, 'Project not found')
      return projectStatusResponseSchema.parse(created)
    })
    setResponseStatus(event, 201)
    return response
  } catch (error) {
    if (error instanceof StatusNameConflictError) throw apiError(409, error.message)
    throw error
  }
})
