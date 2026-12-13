import { createError, defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { deleteSection, SectionDestinationError, SectionProtectedError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { deleteSectionInputSchema, sectionListResponseSchema, sectionResponseSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const key = sectionResponseSchema.shape.key.safeParse(getRouterParam(event, 'key'))

  if (!projectId.success || !key.success) {
    throw createError({ statusCode: 404, statusMessage: 'Section not found' })
  }

  const input = deleteSectionInputSchema.safeParse(getQuery(event))

  if (!input.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid destination' })
  }

  let deleted

  try {
    deleted = await deleteSection(useDatabase(), user.id, projectId.data, key.data, input.data)
  } catch (error) {
    if (error instanceof SectionProtectedError || error instanceof SectionDestinationError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }
    throw error
  }

  if (!deleted) {
    throw createError({ statusCode: 404, statusMessage: 'Section not found' })
  }

  return { ...sectionListResponseSchema.parse({ items: deleted.items }), movedCards: deleted.movedCards }
})
