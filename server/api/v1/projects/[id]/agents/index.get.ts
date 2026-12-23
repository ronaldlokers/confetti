import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listAgents } from '#server/services/projects/agents'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { agentListResponseSchema } from '#shared/contracts/agent'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  // Agents are managed by a signed-in Owner; an API token never does, whatever its scope.
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const items = await listAgents(useDatabase(), user.id, projectId.data)
  if (!items) throw apiError(404, 'Project not found')

  return agentListResponseSchema.parse({ items })
})
