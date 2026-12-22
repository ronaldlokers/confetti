import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listMembers } from '#server/services/projects/members'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { memberListResponseSchema } from '#shared/contracts/member'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const items = await listMembers(useDatabase(), user.id, projectId.data)
  if (!items) throw apiError(404, 'Project not found')

  return memberListResponseSchema.parse({ items })
})
