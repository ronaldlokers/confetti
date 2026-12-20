import { defineEventHandler, getRouterParam, type RequestEvent } from 'nuxt/server'
import { LinkError } from '#server/services/cards/card-links'
import { apiError } from './api-error'
import { requireUser } from './require-user'
import { cardKeySchema } from '#shared/contracts/card'

export function linkHandler<T>(handler: (event: RequestEvent, userId: string, key: string) => Promise<T>) {
  return defineEventHandler(async (event) => {
    const user = await requireUser(event)
    const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
    if (!key.success) throw apiError(404, 'Card not found')
    try {
      return await handler(event, user.id, key.data)
    } catch (error) {
      if (error instanceof LinkError) throw apiError(error.status, error.message)
      throw error
    }
  })
}
