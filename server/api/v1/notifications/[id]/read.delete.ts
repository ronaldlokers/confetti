import { defineEventHandler, getRouterParam } from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import { setNotificationRead } from '#server/services/notifications'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  const id = z.uuid().safeParse(getRouterParam(event, 'id'))
  if (!id.success || !await setNotificationRead(useDatabase(), user.id, id.data, false)) {
    throw apiError(404, 'Notification not found')
  }
})
