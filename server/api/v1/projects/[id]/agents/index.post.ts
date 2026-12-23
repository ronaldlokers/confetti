import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { addAgent } from '#server/services/projects/agents'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { agentCreatedResponseSchema, agentCreateInputSchema } from '#shared/contracts/agent'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const input = await readValidatedBody(event, agentCreateInputSchema)
  const created = await addAgent(useDatabase(), user.id, projectId.data, input)
  if (!created) throw apiError(404, 'Project not found')

  setResponseStatus(event, 201)
  return agentCreatedResponseSchema.parse(created)
})
