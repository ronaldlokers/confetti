import { defineEventHandler, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { editComment } from '#server/services/cards/change-comment'
import { commentRouteError, readCommentRoute } from '#server/utils/comment-route'
import { updateCommentSchema } from '#shared/contracts/comment'

export default defineEventHandler(async (event) => {
  const { userId, key, commentId } = await readCommentRoute(event)
  const { body } = await readValidatedBody(event, updateCommentSchema)
  try {
    return await editComment(useDatabase(), userId, key, commentId, body)
  } catch (error) {
    throw commentRouteError(error)
  }
})
