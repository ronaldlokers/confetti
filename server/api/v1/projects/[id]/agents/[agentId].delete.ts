import { defineEventHandler, getRouterParam, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { removeAgent } from '#server/services/projects/agents'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { agentResponseSchema } from '#shared/contracts/agent'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const agentId = agentResponseSchema.shape.userId.safeParse(getRouterParam(event, 'agentId'))
  if (!projectId.success || !agentId.success) throw apiError(404, 'Agent not found')

  if (!await removeAgent(useDatabase(), user.id, projectId.data, agentId.data)) throw apiError(404, 'Agent not found')

  setResponseStatus(event, 204)
  return null
})
