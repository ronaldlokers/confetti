import {
  createError,
  defineEventHandler,
  readValidatedBody,
  setResponseStatus
} from 'nuxt/server'

import { useDatabase } from '#server/database'
import {
  createProject,
  ProjectPrefixConflictError
} from '#server/services/projects/create-project'
import { requireUser } from '#server/utils/require-user'
import { createProjectSchema, projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const input = await readValidatedBody(event, createProjectSchema)
  let created

  try {
    created = await createProject(useDatabase(), user.id, input)
  } catch (error) {
    if (error instanceof ProjectPrefixConflictError) {
      throw createError({
        status: 409,
        statusText: 'Conflict',
        message: error.message
      })
    }

    throw error
  }

  setResponseStatus(event, 201)

  return projectResponseSchema.parse({
    id: created.id,
    name: created.name,
    prefix: created.prefix,
    createdAt: created.createdAt.toISOString(),
    updatedAt: created.updatedAt.toISOString()
  })
})
