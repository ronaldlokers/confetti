import { defineEventHandler, getRouterParam } from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import { hasNotification, setNotificationRead } from '#server/services/notifications'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'

export function notificationReadRoute(read: boolean) {
  return defineEventHandler(async (event) => {
    const user = await requireUser(event, 'account')
    const id = z.uuid().safeParse(getRouterParam(event, 'id'))
    if (id.success) {
      if (await setNotificationRead(useDatabase(), user.id, id.data, read, user.writableProjectIds)) return
      // Only a token is refused one it may read; any other one does not exist for it.
      if (user.readableProjectIds && await hasNotification(useDatabase(), user.id, id.data, user.readableProjectIds)) throw apiError(403, 'Forbidden')
    }
    throw apiError(404, 'Notification not found')
  })
}
