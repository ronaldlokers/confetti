import { defineEventHandler, getRouterParam, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { revokeInvite } from '#server/services/projects/invites'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { inviteResponseSchema } from '#shared/contracts/invite'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  // An API token never revokes links, whatever its scope.
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const inviteId = inviteResponseSchema.shape.id.safeParse(getRouterParam(event, 'inviteId'))
  if (!projectId.success || !inviteId.success) throw apiError(404, 'Invite link not found')

  const revoked = await revokeInvite(useDatabase(), user.id, projectId.data, inviteId.data)
  if (!revoked) throw apiError(404, 'Invite link not found')

  setResponseStatus(event, 204)
  return null
})
