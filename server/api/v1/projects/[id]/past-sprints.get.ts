import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listPastSprints } from '#server/services/projects/list-past-sprints'
import { requireUser } from '#server/utils/require-user'
import { pastSprintsResponseSchema } from '#shared/contracts/past-sprints'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const history = id.success && await listPastSprints(useDatabase(), id.data, user.id)
  if (!history) throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  return pastSprintsResponseSchema.parse(history)
})
