import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CardTypeRuleError, deleteCardType } from '#server/services/projects/card-types'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardTypeResponseSchema } from '#shared/contracts/card-type'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const typeId = cardTypeResponseSchema.shape.id.safeParse(getRouterParam(event, 'typeId'))
  if (!projectId.success || !typeId.success) throw apiError(404, 'Card type not found')

  try {
    if (!await deleteCardType(useDatabase(), user.id, projectId.data, typeId.data)) throw apiError(404, 'Card type not found')
  } catch (error) {
    if (error instanceof CardTypeRuleError) throw apiError(422, error.message)
    throw error
  }
})
