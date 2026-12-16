import { defineEventHandler, getQuery } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { resolveCardReferences } from '#server/services/cards/card-references'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { cardReferenceListResponseSchema, cardReferencesQuerySchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'project-list')
  const query = cardReferencesQuerySchema.safeParse(getQuery(event))
  if (!query.success) throw apiError(400, 'Invalid card references query')

  return cardReferenceListResponseSchema.parse(await resolveCardReferences(useDatabase(), user.id, query.data.key, user.readableProjectIds))
})
