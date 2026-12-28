import { readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { updateReminder } from '#server/services/cards/card-reminders'
import { reminderHandler, reminderId } from '#server/utils/reminder-handler'
import { updateReminderSchema } from '#shared/contracts/card-reminder'

export default reminderHandler(async (event, userId, key) => {
  const id = reminderId(event)
  const input = await readValidatedBody(event, updateReminderSchema)
  return updateReminder(useDatabase(), userId, key, id, input)
})
