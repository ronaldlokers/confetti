import { randomUUID } from 'node:crypto'

import { and, eq, sql } from 'drizzle-orm'

import { assertUnblocked } from './card-links'
import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { assertNotArchived } from './archive-card'
import { moveCard } from './move-card'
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

export class InvalidPriorityError extends Error {
  constructor() {
    super('Only issues and tasks can have a priority')
  }
}

export class InvalidEstimateError extends Error {
  constructor() {
    super('Only issues can have an estimate')
  }
}

export class InvalidIssueKindError extends Error {
  constructor() {
    super('Only issues can have a kind')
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
    const [ownedProject] = await transaction.select({ id: project.id }).from(project)
      .where(and(eq(project.ownerId, actorId), eq(project.prefix, prefix)))
      .limit(1)
    if (!ownedProject) throw new CardNotFoundError()

    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${ownedProject.id}))`)

    const [existing] = await transaction
      .select()
      .from(card)
      .where(and(eq(card.projectId, ownedProject.id), eq(card.number, number)))
      .limit(1)
      .for('update')

    if (!existing) {
      throw new CardNotFoundError()
    }

    assertNotArchived(existing)
    await assertUnblocked(transaction, existing, values.status)
    await assertProjectNotArchived(transaction, existing.projectId)

    if (existing.type === 'epic' && values.status !== undefined) {
      throw new EpicStatusUpdateError()
    }

    if (existing.type !== 'issue' && values.estimate !== undefined) {
      throw new InvalidEstimateError()
    }

    if (existing.type !== 'issue' && values.issueKind !== undefined) {
      throw new InvalidIssueKindError()
    }

    if (existing.type === 'epic' && values.priority !== undefined) {
      throw new InvalidPriorityError()
    }

    const fields = (['estimate', 'dueDate', 'priority', 'issueKind', 'title', 'description', 'status'] as const)
      .filter(field => values[field] !== undefined && values[field] !== existing[field])

    if (!fields.length) {
      return { ...existing, key }
    }

    const now = new Date()
    const [updated] = await transaction
      .update(card)
      .set({ ...Object.fromEntries(fields.map(field => [field, values[field]])), updatedAt: now })
      .where(eq(card.id, existing.id))
      .returning()

    if (!updated) {
      throw new CardNotFoundError()
    }

    const previous = Object.fromEntries(fields.map(field => [field, existing[field]]))
    const changes = Object.fromEntries(fields.map(field => [field, updated[field]]))
    const event = cardUpdatedEventSchema.parse({
      id: randomUUID(),
      type: 'card.updated',
      version: 1,
      actorId,
      projectId: updated.projectId,
      aggregateType: 'card',
      aggregateId: updated.id,
      payload: {
        key, previous, changes,
        ...(updated.parentCardId ? { parentCardId: updated.parentCardId, title: updated.title } : {})
      },
      occurredAt: now
    })

    await transaction.insert(domainEvent).values(event)

    if (existing.type === 'issue' && existing.status === 'done' && updated.status !== 'done') {
      const [past] = await transaction.select({ id: section.id }).from(section)
        .where(and(eq(section.projectId, updated.projectId), eq(section.key, updated.backlogSection), eq(section.sprintState, 'completed')))
      if (past) return moveCard(transaction, actorId, key, { backlogSection: 'inbox', beforeCardKey: null })
    }
    return { ...updated, key }
  })
}
