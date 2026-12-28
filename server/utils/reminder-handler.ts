import { defineEventHandler, getRouterParam, type RequestEvent } from 'nuxt/server'
import { z } from 'zod'

import { ArchivedCardError } from '#server/services/cards/archive-card'
import { RelativeReminderError, ReminderDormantError, ReminderMovedError, ReminderNotFoundError, SnoozeInPastError } from '#server/services/cards/card-reminders'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { ArchivedProjectError } from '#server/services/projects/archive-project'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema } from '#shared/contracts/card'

export function reminderHandler<T>(run: (event: RequestEvent, userId: string, key: string) => Promise<T>) {
  return defineEventHandler(async (event) => {
    const user = await requireUser(event)
    const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
    if (!key.success) throw apiError(404, 'Card not found')
    try {
      return await run(event, user.id, key.data)
    } catch (error) {
      if (error instanceof CardNotFoundError || error instanceof ReminderNotFoundError) throw apiError(404, error.message)
      if (error instanceof ArchivedCardError || error instanceof ArchivedProjectError || error instanceof ReminderMovedError || error instanceof ReminderDormantError) throw apiError(409, error.message)
      if (error instanceof SnoozeInPastError || error instanceof RelativeReminderError) throw apiError(422, error.message)
      throw error
    }
  })
}

export function reminderId(event: RequestEvent) {
  const id = z.uuid().safeParse(getRouterParam(event, 'reminderId'))
  if (!id.success) throw apiError(404, 'Reminder not found')
  return id.data
}
