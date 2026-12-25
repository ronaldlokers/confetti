import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'
import { z } from 'zod'

import { CardProjectNotFoundError, createEpic } from '#server/services/cards/create-card'
import { apiError } from '#server/utils/api-error'
import { createOnce } from '#server/utils/create-once'
import { requireUser } from '#server/utils/require-user'
import { cardResponseSchema, createEpicSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = z.uuid().safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const input = await readValidatedBody(event, createEpicSchema)
  try {
    const response = await createOnce(event, user.id, { id: projectId.data }, input, async (database) => {
      const epic = await createEpic(database, user.id, projectId.data, input)
      return cardResponseSchema.parse({ ...epic, createdAt: epic.createdAt.toISOString(), updatedAt: epic.updatedAt.toISOString() })
    })
    setResponseStatus(event, 201)
    return response
  } catch (error) {
    if (error instanceof CardProjectNotFoundError) {
      throw apiError(404, error.message)
    }
    throw error
  }
})
