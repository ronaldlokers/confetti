import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { CardTypeNameConflictError, createCardType } from '#server/services/projects/card-types'
import { apiError } from '#server/utils/api-error'
import { createOnce } from '#server/utils/create-once'
import { requireUser } from '#server/utils/require-user'
import { cardTypeCreateInputSchema, cardTypeResponseSchema } from '#shared/contracts/card-type'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const input = await readValidatedBody(event, cardTypeCreateInputSchema)

  try {
    const response = await createOnce(event, user.id, { id: projectId.data }, input, async (database) => {
      const created = await createCardType(database, user.id, projectId.data, input)
      // Thrown inside, so the key stays unused.
      if (!created) throw apiError(404, 'Project not found')
      return cardTypeResponseSchema.parse(created)
    })
    setResponseStatus(event, 201)
    return response
  } catch (error) {
    if (error instanceof CardTypeNameConflictError) throw apiError(409, error.message)
    throw error
  }
})
