import { createError, defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import { CardProjectNotFoundError, createEpic } from '#server/services/cards/create-card'
import { requireUser } from '#server/utils/require-user'
import { cardResponseSchema, createEpicSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = z.uuid().safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw createError({ statusCode: 404, statusMessage: 'Project not found' })

  const input = await readValidatedBody(event, createEpicSchema)
  let epic
  try {
    epic = await createEpic(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof CardProjectNotFoundError) {
      throw createError({ statusCode: 404, statusMessage: error.message })
    }
    throw error
  }

  setResponseStatus(event, 201)
  return cardResponseSchema.parse({ ...epic, createdAt: epic.createdAt.toISOString(), updatedAt: epic.updatedAt.toISOString() })
})
