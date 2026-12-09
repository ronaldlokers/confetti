import { createError, defineEventHandler, getRouterParam, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import {
  moveTask,
  TaskNotFoundError,
  TaskPositionTargetNotFoundError
} from '#server/services/cards/move-task'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema, cardResponseSchema, moveTaskSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  if (!key.success) throw createError({ statusCode: 404, statusMessage: 'Task not found' })

  try {
    const task = await moveTask(useDatabase(), user.id, key.data, await readValidatedBody(event, moveTaskSchema))
    return cardResponseSchema.parse({
      id: task.id,
      key: task.key,
      type: task.type,
      parentCardId: task.parentCardId,
      title: task.title,
      description: task.description,
      backlogSection: task.backlogSection,
      status: task.status,
      rank: task.rank,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString()
    })
  } catch (error) {
    if (error instanceof TaskNotFoundError) {
      throw createError({ statusCode: 404, statusMessage: error.message })
    }
    if (error instanceof TaskPositionTargetNotFoundError) {
      throw createError({ statusCode: 422, statusMessage: error.message })
    }
    throw error
  }
})
