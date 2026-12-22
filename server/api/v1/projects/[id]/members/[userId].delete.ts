import { defineEventHandler, getRouterParam, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { LastOwnerError, removeMemberAs } from '#server/services/projects/members'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { memberResponseSchema } from '#shared/contracts/member'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  // Only a signed-in person manages members; an API token never does, whatever its scope.
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const userId = memberResponseSchema.shape.userId.safeParse(getRouterParam(event, 'userId'))
  if (!projectId.success || !userId.success) throw apiError(404, 'Member not found')

  let removed
  try {
    removed = await removeMemberAs(useDatabase(), user.id, projectId.data, userId.data)
  } catch (error) {
    if (error instanceof LastOwnerError) throw apiError(409, error.message)
    throw error
  }
  if (!removed) throw apiError(404, 'Member not found')

  setResponseStatus(event, 204)
  return null
})
