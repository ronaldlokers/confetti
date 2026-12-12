import { createError, defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { addSection } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { sectionNameInputSchema, sectionResponseSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const input = await readValidatedBody(event, sectionNameInputSchema)
  const created = await addSection(useDatabase(), user.id, projectId.data, input)

  if (!created) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  setResponseStatus(event, 201)

  return sectionResponseSchema.parse(created)
})
