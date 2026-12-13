import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { InvalidTimelineCursorError, listProjectTimeline } from '#server/services/projects/list-project-timeline'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { projectTimelineQuerySchema, projectTimelineResponseSchema } from '#shared/contracts/project-timeline'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))

  if (!projectId.success) {
    throw apiError(404, 'Project not found')
  }

  const query = projectTimelineQuerySchema.safeParse(getQuery(event))

  if (!query.success) {
    throw apiError(400, 'Invalid timeline query')
  }

  const timeline = await listProjectTimeline(useDatabase(), projectId.data, user.id, query.data).catch((error: unknown) => {
    if (error instanceof InvalidTimelineCursorError) {
      throw apiError(400, 'Invalid timeline query')
    }
    throw error
  })

  if (!timeline) {
    throw apiError(404, 'Project not found')
  }

  return projectTimelineResponseSchema.parse(timeline)
})
