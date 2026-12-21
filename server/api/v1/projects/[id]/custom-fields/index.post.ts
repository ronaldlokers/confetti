import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { createCustomField, CustomFieldInputError, CustomFieldNameConflictError } from '#server/services/projects/custom-fields'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { customFieldCreateInputSchema, customFieldResponseSchema } from '#shared/contracts/custom-field'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const input = await readValidatedBody(event, customFieldCreateInputSchema)
  let created

  try {
    created = await createCustomField(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof CustomFieldNameConflictError) {
      throw apiError(409, error.message)
    }
    if (error instanceof CustomFieldInputError) {
      throw apiError(400, error.message)
    }
    throw error
  }

  if (!created) {
    throw apiError(404, 'Project not found')
  }

  setResponseStatus(event, 201)

  return customFieldResponseSchema.parse(created)
})
