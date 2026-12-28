import { useDatabase } from '#server/database'
import { listReminders } from '#server/services/cards/card-reminders'
import { reminderHandler } from '#server/utils/reminder-handler'

export default reminderHandler((_event, userId, key) => listReminders(useDatabase(), userId, key))
