import { createError, defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { getProjectOverview } from '#server/services/projects/get-project-overview'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { projectOverviewQuerySchema, projectOverviewResponseSchema } from '#shared/contracts/project-overview'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  const query = projectOverviewQuerySchema.safeParse(getQuery(event))

  if (!query.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid overview query' })
  }

  const overview = await getProjectOverview(useDatabase(), projectId.data, user.id, query.data.tz)

  if (!overview) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  return projectOverviewResponseSchema.parse(overview)
})
