import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { createInvite } from '#server/services/projects/invites'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { inviteCreateInputSchema, inviteResponseSchema } from '#shared/contracts/invite'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  // An API token never creates links, whatever its scope.
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const input = await readValidatedBody(event, inviteCreateInputSchema)
  const created = await createInvite(useDatabase(), user.id, projectId.data, input)
  if (!created) throw apiError(404, 'Project not found')

  setResponseStatus(event, 201)
  return inviteResponseSchema.parse(created)
})
