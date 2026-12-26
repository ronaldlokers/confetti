import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listRepositories } from '#server/services/connectors/repositories'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { repositoryListResponseSchema } from '#shared/contracts/repository'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const items = projectId.success ? await listRepositories(useDatabase(), user.id, projectId.data) : undefined
  if (!items) throw apiError(404, 'Project not found')
  return repositoryListResponseSchema.parse({ items })
})
