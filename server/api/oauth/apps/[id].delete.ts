import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import { revokeConnectedApp } from '#server/services/oauth/connected-apps'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const id = z.uuid().safeParse(getRouterParam(event, 'id'))
  if (!id.success || !await revokeConnectedApp(useDatabase(), user.id, id.data)) {
    throw createError({ statusCode: 404, statusMessage: 'Connected app not found' })
  }
})
