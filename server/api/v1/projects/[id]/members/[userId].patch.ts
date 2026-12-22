import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { LastOwnerError, setMemberRoleAs } from '#server/services/projects/members'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { memberResponseSchema, memberUpdateInputSchema } from '#shared/contracts/member'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  // Only a signed-in person manages members; an API token never does, whatever its scope.
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  const userId = memberResponseSchema.shape.userId.safeParse(getRouterParam(event, 'userId'))
  if (!projectId.success || !userId.success) throw apiError(404, 'Member not found')

  const { role } = await readValidatedBody(event, memberUpdateInputSchema)
  let changed
  try {
    changed = await setMemberRoleAs(useDatabase(), user.id, projectId.data, userId.data, role)
  } catch (error) {
    if (error instanceof LastOwnerError) throw apiError(409, error.message)
    throw error
  }
  if (!changed) throw apiError(404, 'Member not found')

  return { userId: userId.data, role }
})
