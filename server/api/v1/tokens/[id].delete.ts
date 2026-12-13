import { defineEventHandler, getRouterParam } from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import { revokeToken } from '#server/services/tokens/personal-access-tokens'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const id = z.uuid().safeParse(getRouterParam(event, 'id'))
  if (!id.success || !await revokeToken(useDatabase(), user.id, id.data)) {
    throw apiError(404, 'Token not found')
  }
})
