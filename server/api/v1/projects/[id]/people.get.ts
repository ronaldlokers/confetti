import { defineEventHandler, getQuery, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { searchPeople } from '#server/services/projects/members'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { limitPeopleSearches } from '#server/utils/search-limit'
import { personListResponseSchema, personSearchQuerySchema } from '#shared/contracts/member'
import { projectResponseSchema } from '#shared/contracts/project'

export default defineEventHandler(async (event) => {
  // Only a signed-in person manages members; an API token never does, whatever its scope.
  const user = await requireUser(event, 'session')
  const projectId = projectResponseSchema.shape.id.safeParse(getRouterParam(event, 'id'))
  if (!projectId.success) throw apiError(404, 'Project not found')

  const query = personSearchQuerySchema.safeParse(getQuery(event))
  if (!query.success) throw apiError(400, 'Invalid search')
  limitPeopleSearches(user.id)

  const items = await searchPeople(useDatabase(), user.id, projectId.data, query.data.q)
  if (!items) throw apiError(404, 'Project not found')

  return personListResponseSchema.parse({ items })
})
