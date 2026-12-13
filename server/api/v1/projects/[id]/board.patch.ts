import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { SectionNotFoundError, setBoardSection, SprintRuleError } from '#server/services/projects/sections'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { boardSectionInputSchema, projectResponseSchema } from '#shared/contracts/project'
import { sectionListResponseSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const input = await readValidatedBody(event, boardSectionInputSchema)
  let result

  try {
    result = await setBoardSection(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof SectionNotFoundError || error instanceof SprintRuleError) {
      throw apiError(422, error.message)
    }
    throw error
  }

  if (!result) {
    throw apiError(404, 'Project not found')
  }

  return sectionListResponseSchema.parse(result)
})
