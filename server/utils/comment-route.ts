import { getRouterParam, type RequestEvent } from 'nuxt/server'
import { z } from 'zod'

import { CommentDeletedError, CommentForbiddenError, CommentNotFoundError } from '#server/services/cards/change-comment'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema } from '#shared/contracts/card'

/** The requesting user, card key and comment id; a malformed key or id answers 404 like a missing comment. */
export async function readCommentRoute(event: RequestEvent) {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  const commentId = z.uuid().safeParse(getRouterParam(event, 'commentId'))
  if (!key.success || !commentId.success) throw apiError(404, 'Comment not found')
  return { userId: user.id, key: key.data, commentId: commentId.data }
}

export function commentRouteError(error: unknown) {
  if (error instanceof CommentNotFoundError) return apiError(404, error.message)
  if (error instanceof CommentForbiddenError) return apiError(403, error.message)
  if (error instanceof CommentDeletedError) return apiError(409, error.message)
  return error
}
