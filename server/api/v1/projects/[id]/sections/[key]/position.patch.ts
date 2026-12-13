import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { moveSection, SectionPinnedError, SectionPositionTargetNotFoundError } from '#server/services/projects/sections'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { moveSectionInputSchema, sectionListResponseSchema, sectionResponseSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const key = sectionResponseSchema.shape.key.safeParse(getRouterParam(event, 'key'))

  if (!projectId.success || !key.success) {
    throw apiError(404, 'Section not found')
  }

  const input = await readValidatedBody(event, moveSectionInputSchema)
  let items

  try {
    items = await moveSection(useDatabase(), user.id, projectId.data, key.data, input)
  } catch (error) {
    if (error instanceof SectionPositionTargetNotFoundError || error instanceof SectionPinnedError) {
      throw apiError(422, error.message)
    }
    throw error
  }

  if (!items) {
    throw apiError(404, 'Section not found')
  }

  return sectionListResponseSchema.parse({ items })
})
