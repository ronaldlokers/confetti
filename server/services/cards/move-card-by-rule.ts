import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { cardUpdatedEventSchema } from '#shared/events/card'
import { assertUnblocked, LinkError } from './card-links'
import { cardColumns, withStatus } from './card-status'
import { notifyCardChange } from './notify'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/**
 * The status change that a project's rules make, not a person: `actorId` is no member, so nothing here asks for a role.
 * Expects the project's lock. A card that may not move stays as it is.
 */
export async function moveCardByRule(transaction: Transaction, actorId: string, cardId: string, statusId: string, { from, onlyUnfinished }: { from: string[], onlyUnfinished: boolean }) {
  const [existing] = await transaction.select(cardColumns).from(card).where(eq(card.id, cardId)).for('update')
  if (!existing || existing.archivedAt || existing.type === 'epic' || existing.statusId === statusId) return
  if (onlyUnfinished && existing.status === 'done') return
  if (from.length && !from.includes(existing.statusId)) return

  const updated = await withStatus(transaction, { ...existing, statusId })
  try {
    await assertUnblocked(transaction, existing, updated.status)
  } catch (error) {
    if (error instanceof LinkError) return
    throw error
  }
  // Taking a card out of done would leave it open in a sprint that is over; history stays as it was.
  if (existing.status === 'done' && updated.status !== 'done') {
    const [past] = await transaction.select({ id: section.id }).from(section)
      .where(and(eq(section.projectId, existing.projectId), eq(section.key, existing.backlogSection), eq(section.sprintState, 'completed')))
    if (past) return
  }

  const now = new Date()
  await transaction.update(card).set({ statusId, updatedAt: now }).where(eq(card.id, cardId))
  const [owner] = await transaction.select({ prefix: project.prefix }).from(project).where(eq(project.id, existing.projectId))
  const event = cardUpdatedEventSchema.parse({
    id: randomUUID(),
    type: 'card.updated',
    version: 1,
    actorId,
    projectId: existing.projectId,
    aggregateType: 'card',
    aggregateId: cardId,
    payload: {
      key: `${owner!.prefix}-${existing.number}`,
      previous: { status: existing.status, statusId: existing.statusId, statusName: existing.statusName },
      changes: { status: updated.status, statusId, statusName: updated.statusName },
      ...(existing.parentCardId ? { parentCardId: existing.parentCardId, title: existing.title } : {})
    },
    occurredAt: now
  })
  await transaction.insert(domainEvent).values(event)
  await notifyCardChange(transaction, cardId, [event])
}
