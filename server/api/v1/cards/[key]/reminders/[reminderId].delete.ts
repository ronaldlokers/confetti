import { setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { deleteReminder } from '#server/services/cards/card-reminders'
import { reminderHandler, reminderId } from '#server/utils/reminder-handler'

export default reminderHandler(async (event, userId, key) => {
  await deleteReminder(useDatabase(), userId, key, reminderId(event))
  setResponseStatus(event, 204)
  return null
})
