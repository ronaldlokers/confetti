import { useDatabase } from '#server/database'
import { completeReminder } from '#server/services/cards/card-reminders'
import { reminderHandler, reminderId } from '#server/utils/reminder-handler'

export default reminderHandler((event, userId, key) => completeReminder(useDatabase(), userId, key, reminderId(event)))
