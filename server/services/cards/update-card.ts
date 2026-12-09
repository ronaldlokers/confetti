import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import type { UpdateCardInput } from '#shared/contracts/card'
import { updateCardSchema } from '#shared/contracts/card'
import { cardUpdatedEventSchema } from '#shared/events/card'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class CardNotFoundError extends Error {
  constructor() {
    super('Card not found')
    this.name = 'CardNotFoundError'
  }
}

export class EpicStatusUpdateError extends Error {
  constructor() {
    super('Epic status cannot be set directly')
    this.name = 'EpicStatusUpdateError'
  }
}

export async function updateCard(
  database: TransactionalDatabase,
  actorId: string,
  key: string,
  input: UpdateCardInput
) {
  const values = updateCardSchema.parse(input)
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  return database.transaction(async (transaction) => {
    const [existing] = await transaction
      .select({ card, prefix: project.prefix })
      .from(card)
      .innerJoin(project, eq(card.projectId, project.id))
      .where(and(
        eq(project.ownerId, actorId),
        eq(project.prefix, prefix),
        eq(card.number, number)
      ))
      .limit(1)

    if (!existing) {
      throw new CardNotFoundError()
    }

    if (existing.card.type === 'epic' && values.status !== undefined) {
      throw new EpicStatusUpdateError()
    }

    const changes = Object.fromEntries(
      Object.entries(values).filter(([field, value]) => value !== existing.card[field as keyof typeof existing.card])
    ) as UpdateCardInput

    if (!Object.keys(changes).length) {
      return { ...existing.card, key }
    }

    const now = new Date()
    const [updated] = await transaction
      .update(card)
      .set({ ...changes, updatedAt: now })
      .where(eq(card.id, existing.card.id))
      .returning()

    if (!updated) {
      throw new CardNotFoundError()
    }

    const event = cardUpdatedEventSchema.parse({
      id: randomUUID(),
      type: 'card.updated',
      version: 1,
      actorId,
      projectId: updated.projectId,
      aggregateType: 'card',
      aggregateId: updated.id,
      payload: { key, changes },
      occurredAt: now
    })

    await transaction.insert(domainEvent).values(event)

    return { ...updated, key }
  })
}
