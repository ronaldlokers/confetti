import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { ArchivedCardError } from '#server/services/cards/archive-card'
import { deleteCard } from '#server/services/cards/delete-card'
import { TaskNotFoundError } from '#server/services/cards/delete-task'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema } from '#shared/contracts/card'

// Tasks, issues and epics; the response stays empty as it was for tasks.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  if (!key.success) throw apiError(404, 'Card not found')

  try {
    await deleteCard(useDatabase(), user.id, key.data)
  } catch (error) {
    if (error instanceof CardNotFoundError || error instanceof TaskNotFoundError) {
      throw apiError(404, 'Card not found')
    }
    if (error instanceof ArchivedCardError) throw apiError(409, error.message)
    throw error
  }
})
