import { defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { ArchivedCardError } from '#server/services/cards/archive-card'
import {
  moveTask,
  TaskNotFoundError,
  TaskPositionTargetNotFoundError
} from '#server/services/cards/move-task'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema, cardResponseSchema, moveTaskSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  if (!key.success) throw apiError(404, 'Task not found')

  try {
    const task = await moveTask(useDatabase(), user.id, key.data, await readValidatedBody(event, moveTaskSchema))
    return cardResponseSchema.parse({
      id: task.id,
      key: task.key,
      type: task.type,
      parentCardId: task.parentCardId,
      dueDate: task.dueDate,
      priority: task.priority,
      title: task.title,
      description: task.description,
      backlogSection: task.backlogSection,
      status: task.status,
      statusId: task.statusId,
      statusName: task.statusName,
      rank: task.rank,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString()
    })
  } catch (error) {
    if (error instanceof TaskNotFoundError) {
      throw apiError(404, error.message)
    }
    if (error instanceof TaskPositionTargetNotFoundError) {
      throw apiError(422, error.message)
    }
    if (error instanceof ArchivedCardError) throw apiError(409, error.message)
    throw error
  }
})
