import { createError, defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { renameSection } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { sectionNameInputSchema, sectionResponseSchema } from '#shared/contracts/section'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const key = sectionResponseSchema.shape.key.safeParse(getRouterParam(event, 'key'))

  if (!projectId.success || !key.success) {
    throw createError({ statusCode: 404, statusMessage: 'Section not found' })
  }

  const input = await readValidatedBody(event, sectionNameInputSchema)
  const renamed = await renameSection(useDatabase(), user.id, projectId.data, key.data, input)

  if (!renamed) {
    throw createError({ statusCode: 404, statusMessage: 'Section not found' })
  }

  return sectionResponseSchema.parse(renamed)
})
