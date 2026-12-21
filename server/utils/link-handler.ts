import { defineEventHandler, getRouterParam, type RequestEvent } from 'nuxt/server'
import { ArchivedProjectError } from '#server/services/projects/archive-project'
import { LinkError, type LinkScope } from '#server/services/cards/card-links'
import { apiError } from './api-error'
import { requireUser } from './require-user'
import { cardKeySchema } from '#shared/contracts/card'

export function linkHandler<T>(handler: (event: RequestEvent, userId: string, key: string, scope: LinkScope) => Promise<T>) {
  return defineEventHandler(async (event) => {
    const user = await requireUser(event)
    const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
    if (!key.success) throw apiError(404, 'Card not found')
    try {
      return await handler(event, user.id, key.data, { read: user.readableProjectIds, write: user.writableProjectIds })
    } catch (error) {
      if (error instanceof LinkError) throw apiError(error.status, error.message)
      if (error instanceof ArchivedProjectError) throw apiError(409, error.message)
      throw error
    }
  })
}
