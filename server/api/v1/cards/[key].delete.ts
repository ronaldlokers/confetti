import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { deleteTask, TaskNotFoundError } from '#server/services/cards/delete-task'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  if (!key.success) throw apiError(404, 'Task not found')

  try {
    await deleteTask(useDatabase(), user.id, key.data)
  } catch (error) {
    if (error instanceof TaskNotFoundError) {
      throw apiError(404, error.message)
    }
    throw error
  }
})
