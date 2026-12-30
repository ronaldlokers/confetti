import { defineEventHandler, getRouterParam, type RequestEvent } from 'nuxt/server'
import { z } from 'zod'
import { AttachmentError } from '#server/services/cards/card-attachments'
import { ArchivedProjectError } from '#server/services/projects/archive-project'
import { cardKeySchema } from '#shared/contracts/card'
import { apiError } from './api-error'
import { requireUser } from './require-user'

export function attachmentHandler<T>(handler: (event: RequestEvent, userId: string, key: string) => Promise<T>) {
  return defineEventHandler(async (event) => {
    const user = await requireUser(event)
    const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
    if (!key.success) throw apiError(404, 'Card not found')
    try {
      return await handler(event, user.id, key.data)
    } catch (error) {
      if (error instanceof AttachmentError) throw apiError(error.status, error.message)
      if (error instanceof ArchivedProjectError) throw apiError(409, error.message)
      throw error
    }
  })
}

export function attachmentId(event: RequestEvent) {
  const id = z.uuid().safeParse(getRouterParam(event, 'attachmentId'))
  if (!id.success) throw apiError(404, 'Attachment not found')
  return id.data
}
