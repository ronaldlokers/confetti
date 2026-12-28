import { readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { snoozeReminder } from '#server/services/cards/card-reminders'
import { reminderHandler, reminderId } from '#server/utils/reminder-handler'
import { snoozeReminderSchema } from '#shared/contracts/card-reminder'

export default reminderHandler(async (event, userId, key) => {
  const id = reminderId(event)
  const { until } = await readValidatedBody(event, snoozeReminderSchema)
  return snoozeReminder(useDatabase(), userId, key, id, until)
})
