import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CardTypeNameConflictError, CardTypeRuleError, updateCardType } from '#server/services/projects/card-types'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardTypeResponseSchema, cardTypeUpdateInputSchema } from '#shared/contracts/card-type'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const typeId = cardTypeResponseSchema.shape.id.safeParse(getRouterParam(event, 'typeId'))
  if (!projectId.success || !typeId.success) throw apiError(404, 'Card type not found')

  const input = await readValidatedBody(event, cardTypeUpdateInputSchema)

  try {
    const updated = await updateCardType(useDatabase(), user.id, projectId.data, typeId.data, input)
    if (!updated) throw apiError(404, 'Card type not found')
    return cardTypeResponseSchema.parse(updated)
  } catch (error) {
    if (error instanceof CardTypeNameConflictError) throw apiError(409, error.message)
    if (error instanceof CardTypeRuleError) throw apiError(422, error.message)
    throw error
  }
})
