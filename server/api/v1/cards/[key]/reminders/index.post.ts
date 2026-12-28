import { readValidatedBody, setResponseStatus } from 'nuxt/server'

import { createReminder } from '#server/services/cards/card-reminders'
import { createOnce } from '#server/utils/create-once'
import { reminderHandler } from '#server/utils/reminder-handler'
import { createReminderSchema } from '#shared/contracts/card-reminder'

export default reminderHandler(async (event, userId, key) => {
  const input = await readValidatedBody(event, createReminderSchema)
  const reminder = await createOnce(event, userId, { prefix: key.slice(0, key.lastIndexOf('-')) }, input, database =>
    createReminder(database, userId, key, input))
  setResponseStatus(event, 201)
  return reminder
})
