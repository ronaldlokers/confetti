import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { markAllNotificationsRead } from '#server/services/notifications'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  await markAllNotificationsRead(useDatabase(), user.id)
})
