import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { getCard } from '#server/services/cards/get-card'
import { requireUser } from '#server/utils/require-user'
import { cardDetailResponseSchema, cardKeySchema } from '#shared/contracts/card'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))

  if (!key.success) {
    throw createError({ status: 404, statusMessage: 'Card not found' })
  }

  const card = await getCard(useDatabase(), key.data, user.id)

  if (!card) {
    throw createError({ status: 404, statusMessage: 'Card not found' })
  }

  return cardDetailResponseSchema.parse({
    id: card.id,
    key: card.key,
    title: card.title,
    description: card.description,
    backlogSection: card.backlogSection,
    status: card.status,
    rank: card.rank,
    createdAt: card.createdAt.toISOString(),
    updatedAt: card.updatedAt.toISOString(),
    project: {
      id: card.projectId,
      name: card.projectName
    }
  })
})
