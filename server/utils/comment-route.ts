import { defineEventHandler, getRouterParam, type RequestEvent } from 'nuxt/server'
import { z } from 'zod'

import { useDatabase } from '#server/database'
import { ArchivedCardError } from '#server/services/cards/archive-card'
import { CommentDeletedError, CommentForbiddenError, CommentNotFoundError } from '#server/services/cards/change-comment'
import { setReaction } from '#server/services/cards/react-to-comment'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { REACTION_EMOJI } from '#shared/constants/emoji'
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
  if (error instanceof CommentDeletedError || error instanceof ArchivedCardError) return apiError(409, error.message)
  return error
}

/** PUT adds the user's reaction with the path's emoji, DELETE removes it; both answer the comment. */
export function reactionHandler(on: boolean) {
  return defineEventHandler(async (event) => {
    const { userId, key, commentId } = await readCommentRoute(event)
    const emoji = getRouterParam(event, 'emoji', { decode: true }) ?? ''
    if (!REACTION_EMOJI.has(emoji)) throw apiError(400, 'Unknown emoji')
    try {
      return await setReaction(useDatabase(), userId, key, commentId, emoji, on)
    } catch (error) {
      throw commentRouteError(error)
    }
  })
}
