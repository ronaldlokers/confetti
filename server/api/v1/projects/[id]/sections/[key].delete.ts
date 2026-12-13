import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { deleteSection, SectionDestinationError, SectionProtectedError } from '#server/services/projects/sections'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { closeSectionInputSchema, sectionListResponseSchema, sectionResponseSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const key = sectionResponseSchema.shape.key.safeParse(getRouterParam(event, 'key'))

  if (!projectId.success || !key.success) {
    throw apiError(404, 'Section not found')
  }

  const input = closeSectionInputSchema.safeParse(getQuery(event))

  if (!input.success) {
    throw apiError(400, 'Invalid destination')
  }

  let deleted

  try {
    deleted = await deleteSection(useDatabase(), user.id, projectId.data, key.data, input.data)
  } catch (error) {
    if (error instanceof SectionProtectedError || error instanceof SectionDestinationError) {
      throw apiError(422, error.message)
    }
    throw error
  }

  if (!deleted) {
    throw apiError(404, 'Section not found')
  }

  return { ...sectionListResponseSchema.parse({ items: deleted.items }), movedCards: deleted.movedCards }
})
