import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import type { CreateCardInput } from '#shared/contracts/card'
import { createCardSchema } from '#shared/contracts/card'
import { cardCreatedEventSchema } from '#shared/events/card'
import { allocateCardNumberAndRank } from './allocate-card-number-and-rank'

type TransactionalDatabase = Pick<Database, 'transaction'>

export class CardProjectNotFoundError extends Error {
  constructor() {
    super('Project not found')
    this.name = 'CardProjectNotFoundError'
  }
}

export async function createCard(
  database: TransactionalDatabase,
  actorId: string,
  projectId: string,
  input: CreateCardInput
) {
  const values = createCardSchema.parse(input)

  return database.transaction(async (transaction) => {
    const [ownedProject] = await transaction
      .select({ prefix: project.prefix })
      .from(project)
      .where(and(eq(project.id, projectId), eq(project.ownerId, actorId)))

    if (!ownedProject) {
      throw new CardProjectNotFoundError()
    }

    const allocation = await allocateCardNumberAndRank(transaction, projectId)
    const [created] = await transaction
      .insert(card)
      .values({ projectId, ...values, ...allocation })
      .returning()

    if (!created) {
      throw new Error('Card was not returned after creation')
    }

    const key = `${ownedProject.prefix}-${created.number}`
    const event = cardCreatedEventSchema.parse({
      id: randomUUID(),
      type: 'card.created',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'card',
      aggregateId: created.id,
      payload: {
        key,
        title: created.title,
        description: created.description,
        backlogSection: created.backlogSection,
        status: created.status,
        rank: created.rank
      },
      occurredAt: new Date()
    })

    await transaction.insert(domainEvent).values(event)

    return { ...created, key }
  })
}
