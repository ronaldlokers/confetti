import { defineEventHandler, getRouterParam, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { disconnectRepository } from '#server/services/connectors/repositories'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { projectResponseSchema } from '#shared/contracts/project'
import { repositoryResponseSchema } from '#shared/contracts/repository'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const repositoryId = repositoryResponseSchema.shape.id.safeParse(getRouterParam(event, 'repositoryId'))
  const done = projectId.success && repositoryId.success
    && await disconnectRepository(useDatabase(), user.id, projectId.data, repositoryId.data)
  if (!done) throw apiError(404, 'Repository not found')

  setResponseStatus(event, 204)
  return null
})
