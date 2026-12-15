import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { deleteComment } from '#server/services/cards/change-comment'
import { commentRouteError, readCommentRoute } from '#server/utils/comment-route'

// Answers the tombstone: body null, the retained versions stay hidden.
export default defineEventHandler(async (event) => {
  const { userId, key, commentId } = await readCommentRoute(event)
  try {
    return await deleteComment(useDatabase(), userId, key, commentId)
  } catch (error) {
    throw commentRouteError(error)
  }
})
