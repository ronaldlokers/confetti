import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import { listEpics } from '#server/services/cards/list-epics'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { epicListQuerySchema, epicListResponseSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = z.uuid().safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const epics = await listEpics(useDatabase(), projectId.data, user.id, epicListQuerySchema.parse(getQuery(event)).archived === 'true')
  if (!epics) throw apiError(404, 'Project not found')

  return epicListResponseSchema.parse(epics.map(epic => ({
    ...epic,
    archivedAt: epic.archivedAt?.toISOString() ?? null,
    createdAt: epic.createdAt.toISOString(),
    updatedAt: epic.updatedAt.toISOString()
  })))
})
