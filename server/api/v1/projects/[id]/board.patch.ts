import { createError, defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { SectionNotFoundError, setBoardSection, SprintRuleError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import { boardSectionInputSchema, projectResponseSchema } from '#shared/contracts/project'
import { sectionListResponseSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const input = await readValidatedBody(event, boardSectionInputSchema)
  let result

  try {
    result = await setBoardSection(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof SectionNotFoundError || error instanceof SprintRuleError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }
    throw error
  }

  if (!result) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  return sectionListResponseSchema.parse(result)
})
