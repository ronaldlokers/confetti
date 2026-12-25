import { defineEventHandler, getQuery } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listNotifications } from '#server/services/notifications'
import { InvalidTimelineCursorError } from '#server/services/projects/list-project-timeline'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { notificationQuerySchema } from '#shared/contracts/notification'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'account')
  const query = notificationQuerySchema.safeParse(getQuery(event))
  if (!query.success) throw apiError(400, 'Invalid notification query')

  return listNotifications(useDatabase(), user.id, query.data, user.readableProjectIds).catch((error: unknown) => {
    if (error instanceof InvalidTimelineCursorError) throw apiError(400, 'Invalid notification query')
    throw error
  })
})
