import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import { listEpics } from '#server/services/cards/list-epics'
import { requireUser } from '#server/utils/require-user'
import { epicListResponseSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = z.uuid().safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw createError({ statusCode: 404, statusMessage: 'Project not found' })

  const epics = await listEpics(useDatabase(), projectId.data, user.id)
  if (!epics) throw createError({ statusCode: 404, statusMessage: 'Project not found' })

  return epicListResponseSchema.parse(epics.map(epic => ({
    ...epic,
    createdAt: epic.createdAt.toISOString(),
    updatedAt: epic.updatedAt.toISOString()
  })))
})
