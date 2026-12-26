import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { markAllNotificationsRead } from '#server/services/notifications'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'account')
  if (user.writableProjectIds?.length === 0) throw apiError(403, 'Forbidden')
  await markAllNotificationsRead(useDatabase(), user.id, user.writableProjectIds)
})
