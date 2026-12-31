import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { CardTypeRuleError, listProjectCardTypes, reorderCardTypes } from '#server/services/projects/card-types'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardTypeListResponseSchema, cardTypeOrderInputSchema } from '#shared/contracts/card-type'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const { ids } = await readValidatedBody(event, cardTypeOrderInputSchema)
  const database = useDatabase()
  try {
    if (!await reorderCardTypes(database, user.id, projectId.data, ids)) throw apiError(404, 'Project not found')
  } catch (error) {
    if (error instanceof CardTypeRuleError) throw apiError(422, error.message)
    throw error
  }

  return cardTypeListResponseSchema.parse({ items: await listProjectCardTypes(database, projectId.data, user.id, true) })
})
