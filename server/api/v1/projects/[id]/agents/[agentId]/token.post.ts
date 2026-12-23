import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { regenerateAgentToken } from '#server/services/projects/agents'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { agentResponseSchema, agentTokenInputSchema, agentTokenResponseSchema } from '#shared/contracts/agent'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const agentId = agentResponseSchema.shape.userId.safeParse(getRouterParam(event, 'agentId'))
  if (!projectId.success || !agentId.success) throw apiError(404, 'Agent not found')

  const input = await readValidatedBody(event, agentTokenInputSchema)
  const token = await regenerateAgentToken(useDatabase(), user.id, projectId.data, agentId.data, input)
  if (!token) throw apiError(404, 'Agent not found')

  return agentTokenResponseSchema.parse(token)
})
