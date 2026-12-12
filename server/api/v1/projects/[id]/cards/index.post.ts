import {
  createError,
  defineEventHandler,
  getRouterParam,
  readValidatedBody,
  setResponseStatus
} from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import {
  CardProjectNotFoundError,
  createCard
} from '#server/services/cards/create-card'
import { CardEpicValidationError } from '#server/services/cards/update-card-epic'
import { SectionNotFoundError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import { cardResponseSchema, createCardSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = z.uuid().safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const input = await readValidatedBody(event, createCardSchema)
  let created

  try {
    created = await createCard(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof CardProjectNotFoundError) {
      throw createError({ statusCode: 404, statusMessage: error.message })
    }

    if (error instanceof SectionNotFoundError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }

    if (error instanceof CardEpicValidationError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }

    throw error
  }

  setResponseStatus(event, 201)

  return cardResponseSchema.parse({
    id: created.id,
    key: created.key,
    title: created.title,
    description: created.description,
    backlogSection: created.backlogSection,
    status: created.status,
    rank: created.rank,
    createdAt: created.createdAt.toISOString(),
    updatedAt: created.updatedAt.toISOString()
  })
})
