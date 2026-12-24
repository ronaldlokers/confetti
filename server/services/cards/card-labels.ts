import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { cardLabel, label } from '#server/database/schema/label'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { cardKeySchema } from '#shared/contracts/card'
import { cardLabelAddedEventSchema, cardLabelRemovedEventSchema } from '#shared/events/card'
import { getCard } from './get-card'
import { CardNotFoundError } from './update-card'
import { assertNotArchived } from './archive-card'

export class LabelNotFoundError extends Error {
  constructor() {
    super('Label not found')
    this.name = 'LabelNotFoundError'
  }
}

export class ArchivedLabelError extends Error {
  constructor() {
    super('An archived label cannot be assigned')
    this.name = 'ArchivedLabelError'
  }
}

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/**
 * Adds or removes one label of a card the caller has locked or just created, with its event when something changed.
 * Throws LabelNotFoundError for a label outside the card's project and ArchivedLabelError when adding an archived one.
 */
export async function applyLabel(transaction: Transaction, actorId: string, owned: { id: string, projectId: string, key: string }, labelId: string, assigned: boolean) {
  // A share lock keeps the label from being archived between this check and the insert.
  const [found] = await transaction.select({ archivedAt: label.archivedAt }).from(label)
    .where(and(eq(label.projectId, owned.projectId), eq(label.id, labelId)))
    .limit(1)
    .for('share')
  if (!found) throw new LabelNotFoundError()

  let changed
  if (assigned) {
    if (found.archivedAt) throw new ArchivedLabelError()
    changed = await transaction.insert(cardLabel).values({ projectId: owned.projectId, cardId: owned.id, labelId })
      .onConflictDoNothing().returning({ labelId: cardLabel.labelId })
  } else {
    changed = await transaction.delete(cardLabel).where(and(eq(cardLabel.cardId, owned.id), eq(cardLabel.labelId, labelId)))
      .returning({ labelId: cardLabel.labelId })
  }
  if (changed.length === 0) return

  const schema = assigned ? cardLabelAddedEventSchema : cardLabelRemovedEventSchema
  await transaction.insert(domainEvent).values(schema.parse({
    id: randomUUID(),
    type: assigned ? 'card.label.added' : 'card.label.removed',
    version: 1,
    actorId,
    projectId: owned.projectId,
    aggregateType: 'card',
    aggregateId: owned.id,
    payload: { key: owned.key, labelId },
    occurredAt: new Date()
  }))
}

/**
 * Adds (assigned true) or removes a label of the card's own project, writing card.label.added or card.label.removed
 * in the same transaction. Adding an assigned label or removing a missing one changes nothing and writes no event.
 * Throws CardNotFoundError for a card in a project the actor is not in, ProjectForbiddenError below the Member role, LabelNotFoundError for a label outside its project,
 * and ArchivedLabelError when adding an archived label.
 */
export async function setCardLabel(database: Pick<Database, 'transaction'>, actorId: string, key: string, labelId: string, assigned: boolean) {
  if (!cardKeySchema.safeParse(key).success) throw new CardNotFoundError()
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  return database.transaction(async (transaction) => {
    const access = await requireProjectRole(transaction, actorId, { prefix }, 'member')
    if (!access) throw new CardNotFoundError()
    const [owned] = await transaction.select({ id: card.id, projectId: card.projectId, archivedAt: card.archivedAt }).from(card)
      .where(and(eq(card.projectId, access.id), eq(card.number, number)))
      .limit(1)
      .for('update', { of: card })
    if (!owned) throw new CardNotFoundError()
    assertNotArchived(owned)
    await assertProjectNotArchived(transaction, owned.projectId)

    await applyLabel(transaction, actorId, { ...owned, key }, labelId, assigned)

    const result = await getCard(transaction, key, actorId)
    if (!result) throw new CardNotFoundError()
    return result
  })
}
