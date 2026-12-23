import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listInvites } from '#server/services/projects/invites'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { inviteListResponseSchema } from '#shared/contracts/invite'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  // Links carry a secret, so only a signed-in Owner reads them; an API token never does, whatever its scope.
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const items = await listInvites(useDatabase(), user.id, projectId.data)
  if (!items) throw apiError(404, 'Project not found')

  return inviteListResponseSchema.parse({ items })
})
