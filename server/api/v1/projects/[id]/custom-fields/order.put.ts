import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CustomFieldInputError, reorderCustomFields } from '#server/services/projects/custom-fields'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { customFieldListResponseSchema, customFieldOrderInputSchema } from '#shared/contracts/custom-field'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const { ids } = await readValidatedBody(event, customFieldOrderInputSchema)
  let items

  try {
    items = await reorderCustomFields(useDatabase(), user.id, projectId.data, ids)
  } catch (error) {
    if (error instanceof CustomFieldInputError) {
      throw apiError(422, error.message)
    }
    throw error
  }

  if (!items) {
    throw apiError(404, 'Project not found')
  }

  return customFieldListResponseSchema.parse({ items })
})
