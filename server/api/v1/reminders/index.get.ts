import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listMyReminders } from '#server/services/cards/card-reminders'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'account')
  return listMyReminders(useDatabase(), user.id, user.readableProjectIds, user.writableProjectIds)
})
