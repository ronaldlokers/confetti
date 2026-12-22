import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { addMember, AlreadyMemberError, PersonNotFoundError } from '#server/services/projects/members'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { memberAddInputSchema } from '#shared/contracts/member'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  // Only a signed-in person manages members; an API token never does, whatever its scope.
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const input = await readValidatedBody(event, memberAddInputSchema)
  let added
  try {
    added = await addMember(useDatabase(), user.id, projectId.data, input.userId, input.role)
  } catch (error) {
    if (error instanceof AlreadyMemberError) throw apiError(409, error.message)
    if (error instanceof PersonNotFoundError) throw apiError(404, error.message)
    throw error
  }
  if (!added) throw apiError(404, 'Project not found')

  setResponseStatus(event, 201)
  return { userId: input.userId, role: input.role }
})
