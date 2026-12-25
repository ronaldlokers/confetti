import { defineEventHandler, getRouterParam, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { ArchivedCardError } from '#server/services/cards/archive-card'
import { createComment } from '#server/services/cards/create-comment'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { apiError } from '#server/utils/api-error'
import { createOnce } from '#server/utils/create-once'
import { requireUser } from '#server/utils/require-user'
import { cardKeySchema } from '#shared/contracts/card'
import { createCommentSchema } from '#shared/contracts/comment'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  if (!key.success) throw apiError(404, 'Card not found')

  const { body } = await readValidatedBody(event, createCommentSchema)
  try {
    const comment = await createOnce(event, user.id, { prefix: key.data.slice(0, key.data.lastIndexOf('-')) }, { body }, database =>
      createComment(database, user.id, key.data, body))
    setResponseStatus(event, 201)
    return comment
  } catch (error) {
    if (error instanceof CardNotFoundError) throw apiError(404, error.message)
    if (error instanceof ArchivedCardError) throw apiError(409, error.message)
    throw error
  }
})
