import type { getCard } from '#server/services/cards/get-card'
import { visibleBlockers } from '#server/services/cards/card-links'
import { cardDetailResponseSchema } from '#shared/contracts/card'

function serializeDates<T extends { createdAt: Date, updatedAt: Date }>(card: T) {
  return { ...card, createdAt: card.createdAt.toISOString(), updatedAt: card.updatedAt.toISOString() }
}

export function serializeCardDetail(card: NonNullable<Awaited<ReturnType<typeof getCard>>>, readablePrefixes?: string[]) {
  return cardDetailResponseSchema.parse({
    ...serializeDates(visibleBlockers(card, readablePrefixes)),
    archivedAt: card.archivedAt?.toISOString() ?? null,
    tasks: card.tasks.map(task => serializeDates(visibleBlockers(task, readablePrefixes))),
    issues: card.issues.map(serializeDates),
    project: { id: card.projectId, name: card.projectName }
  })
}
