import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listComments } from '#server/services/cards/list-comments'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const comments = await listComments(useDatabase(), user.id, getRouterParam(event, 'key') ?? '')
  if (!comments) throw apiError(404, 'Card not found')
  return comments
})
