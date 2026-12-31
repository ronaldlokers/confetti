import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { ArchivedCardError } from '#server/services/cards/archive-card'
import { CardParentError } from '#server/services/cards/card-type'
import { createTask, TaskParentNotFoundError } from '#server/services/cards/create-task'
import { apiError } from '#server/utils/api-error'
import { createOnce } from '#server/utils/create-once'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema, cardResponseSchema, createTaskSchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  if (!key.success) throw apiError(404, 'Card not found')

  try {
    const input = await readValidatedBody(event, createTaskSchema)
    const response = await createOnce(event, user.id, { prefix: key.data.slice(0, key.data.lastIndexOf('-')) }, input, async (database) => {
      const task = await createTask(database, user.id, key.data, input)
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
    })
    setResponseStatus(event, 201)
    return response
  } catch (error) {
    if (error instanceof TaskParentNotFoundError) {
      throw apiError(404, error.message)
    }
    if (error instanceof CardParentError) throw apiError(422, error.message)
    if (error instanceof ArchivedCardError) throw apiError(409, error.message)
    throw error
  }
})
