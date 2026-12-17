import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, or, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardComment } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { cardKeySchema } from '#shared/contracts/card'
import { cardDeletedEventSchema, cardUpdatedEventSchema } from '#shared/events/card'
import { assertNotArchived } from './archive-card'
import { removeTask } from './delete-task'
import { CardNotFoundError } from './update-card'

/**
 * Deletes a card of any type in one transaction under the project lock. A task goes as before. An issue takes
 * its tasks along; an epic releases its issues (only the epic link changes). Card numbers are never reused
 * (project.last_card_number), and the domain events stay: they reference ids and keys, not rows. Comments on the
 * deleted cards go with them, every version included: deleting is permanent, archiving is the recoverable option.
 */
export async function deleteCard(database: Pick<Database, 'transaction'>, actorId: string, key: string) {
  if (!cardKeySchema.safeParse(key).success) throw new CardNotFoundError()
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))
  const keyFor = (value: number) => `${prefix}-${value}`

  return database.transaction(async (transaction) => {
    const [ownedProject] = await transaction.select({ id: project.id }).from(project)
      .where(and(eq(project.ownerId, actorId), eq(project.prefix, prefix)))
      .limit(1)
    if (!ownedProject) throw new CardNotFoundError()

    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${ownedProject.id}))`)
    await assertProjectNotArchived(transaction, ownedProject.id)

    const [existing] = await transaction.select().from(card)
      .where(and(eq(card.projectId, ownedProject.id), eq(card.number, number)))
      .limit(1)
      .for('update')
    if (!existing) throw new CardNotFoundError()

    if (existing.type === 'task') {
      assertNotArchived(existing)
      return removeTask(transaction, actorId, key, ownedProject.id, number)
    }

    await transaction.delete(cardComment).where(inArray(cardComment.cardId, transaction.select({ id: card.id }).from(card)
      .where(or(eq(card.id, existing.id), and(eq(card.parentCardId, existing.id), eq(card.type, 'task'))))))

    const now = new Date()
    const taskKeys: string[] = []
    const unlinkedIssueKeys: string[] = []

    if (existing.type === 'issue') {
      const tasks = await transaction.delete(card)
        .where(and(eq(card.projectId, existing.projectId), eq(card.parentCardId, existing.id), eq(card.type, 'task')))
        .returning({ number: card.number })
      taskKeys.push(...tasks.map(task => task.number).sort((a, b) => a - b).map(keyFor))
    } else {
      // Same line an epic change writes, one per issue, so each issue's history shows the unlink.
      const issues = await transaction.select({ id: card.id, number: card.number }).from(card)
        .where(and(eq(card.projectId, existing.projectId), eq(card.epicId, existing.id)))
        .orderBy(asc(card.rank))
        .for('update')
      for (const issue of issues) {
        await transaction.update(card).set({ epicId: null, updatedAt: now }).where(eq(card.id, issue.id))
        unlinkedIssueKeys.push(keyFor(issue.number))
        await transaction.insert(domainEvent).values(cardUpdatedEventSchema.parse({
          id: randomUUID(),
          type: 'card.updated',
          version: 1,
          actorId,
          projectId: existing.projectId,
          aggregateType: 'card',
          aggregateId: issue.id,
          payload: { key: keyFor(issue.number), previous: { epicKey: key }, changes: { epicKey: null } },
          occurredAt: now
        }))
      }
    }

    await transaction.delete(card).where(eq(card.id, existing.id))
    await transaction.insert(domainEvent).values(cardDeletedEventSchema.parse({
      id: randomUUID(),
      type: 'card.deleted',
      version: 2,
      actorId,
      projectId: existing.projectId,
      aggregateType: 'card',
      aggregateId: existing.id,
      payload: {
        key,
        title: existing.title,
        type: existing.type,
        ...(taskKeys.length ? { taskKeys } : {}),
        ...(unlinkedIssueKeys.length ? { unlinkedIssueKeys } : {})
      },
      occurredAt: now
    }))
  })
}
