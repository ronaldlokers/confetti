import {
  defineEventHandler,
  readValidatedBody,
  setResponseStatus
} from 'nuxt/server'

import {
  createProject,
  CreateProjectForbiddenError,
  ProjectPrefixConflictError
} from '#server/services/projects/create-project'
import { apiError } from '#server/utils/api-error'
import { createOnce } from '#server/utils/create-once'
import { requireUser } from '#server/utils/require-user'
import { createProjectSchema, projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'account')
  const token = event.context.apiToken
  if (token && !token.canCreateProjects) throw apiError(403, 'Forbidden')
  const input = await readValidatedBody(event, createProjectSchema)

  try {
    const response = await createOnce(event, user.id, { prefix: input.prefix }, input, async (database) => {
      const created = await createProject(database, user.id, input, token)
      return projectResponseSchema.parse({
        id: created.id,
        name: created.name,
        prefix: created.prefix,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString()
      })
    })
    setResponseStatus(event, 201)
    return response
  } catch (error) {
    if (error instanceof ProjectPrefixConflictError) throw apiError(409, error.message)
    if (error instanceof CreateProjectForbiddenError) throw apiError(403, error.message)
    throw error
  }
})
