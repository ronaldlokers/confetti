import { readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { completeReminder } from '#server/services/cards/card-reminders'
import { reminderHandler, reminderId } from '#server/utils/reminder-handler'
import { completeReminderSchema } from '#shared/contracts/card-reminder'

export default reminderHandler(async (event, userId, key) => {
  const id = reminderId(event)
  const { at } = await readValidatedBody(event, completeReminderSchema)
  return completeReminder(useDatabase(), userId, key, id, at)
})
