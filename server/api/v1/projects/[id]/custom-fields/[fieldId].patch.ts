import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CustomFieldInputError, CustomFieldNameConflictError, updateCustomField } from '#server/services/projects/custom-fields'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { customFieldResponseSchema, customFieldUpdateInputSchema } from '#shared/contracts/custom-field'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const fieldId = customFieldResponseSchema.shape.id.safeParse(getRouterParam(event, 'fieldId'))

  if (!projectId.success || !fieldId.success) {
    throw apiError(404, 'Custom field not found')
  }

  const input = await readValidatedBody(event, customFieldUpdateInputSchema)
  let updated

  try {
    updated = await updateCustomField(useDatabase(), user.id, projectId.data, fieldId.data, input)
  } catch (error) {
    if (error instanceof CustomFieldNameConflictError) {
      throw apiError(409, error.message)
    }
    if (error instanceof CustomFieldInputError) {
      throw apiError(400, error.message)
    }
    throw error
  }

  if (!updated) {
    throw apiError(404, 'Custom field not found')
  }

  return customFieldResponseSchema.parse(updated)
})
