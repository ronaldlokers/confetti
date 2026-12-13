import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { completeSprint, SectionDestinationError, SprintRuleError } from '#server/services/projects/sections'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { sectionListResponseSchema, sectionResponseSchema, closeSectionInputSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const key = sectionResponseSchema.shape.key.safeParse(getRouterParam(event, 'key'))

  if (!projectId.success || !key.success) {
    throw apiError(404, 'Section not found')
  }

  const input = await readValidatedBody(event, closeSectionInputSchema)
  let changed

  try {
    changed = await completeSprint(useDatabase(), user.id, projectId.data, key.data, input)
  } catch (error) {
    if (error instanceof SprintRuleError || error instanceof SectionDestinationError) {
      throw apiError(422, error.message)
    }
    throw error
  }

  if (!changed) {
    throw apiError(404, 'Section not found')
  }

  return sectionListResponseSchema.parse(changed)
})
