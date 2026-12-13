import { createError, defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { completeSprint, SectionDestinationError, SprintRuleError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { sectionListResponseSchema, sectionResponseSchema, closeSectionInputSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const key = sectionResponseSchema.shape.key.safeParse(getRouterParam(event, 'key'))

  if (!projectId.success || !key.success) {
    throw createError({ statusCode: 404, statusMessage: 'Section not found' })
  }

  const input = await readValidatedBody(event, closeSectionInputSchema)
  let changed

  try {
    changed = await completeSprint(useDatabase(), user.id, projectId.data, key.data, input)
  } catch (error) {
    if (error instanceof SprintRuleError || error instanceof SectionDestinationError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }
    throw error
  }

  if (!changed) {
    throw createError({ statusCode: 404, statusMessage: 'Section not found' })
  }

  return sectionListResponseSchema.parse(changed)
})
