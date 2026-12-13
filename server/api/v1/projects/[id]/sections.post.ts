import { createError, defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { addSection, SprintRuleError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { sectionCreateInputSchema, sectionResponseSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const input = await readValidatedBody(event, sectionCreateInputSchema)
  let created

  try {
    created = await addSection(useDatabase(), user.id, projectId.data, input)
  } catch (error) {
    if (error instanceof SprintRuleError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }
    throw error
  }

  if (!created) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  setResponseStatus(event, 201)

  return sectionResponseSchema.parse(created)
})
