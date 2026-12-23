import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardAssignee } from '#server/database/schema/card-assignee'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { roleAllows } from '#shared/constants/project'
import { cardKeySchema } from '#shared/contracts/card'
import { cardAssigneeAddedEventSchema, cardAssigneeRemovedEventSchema } from '#shared/events/card'
import { assertNotArchived } from './archive-card'
import { CardNotFoundError } from './update-card'

type Transaction = Parameters<Parameters<Pick<Database, 'transaction'>['transaction']>[0]>[0]

export class NotAssignableError extends Error {
  constructor() {
    super('Only Owners and Members of the project can be assigned')
    this.name = 'NotAssignableError'
  }
}

const assigneeEvent = (added: boolean, actorId: string, projectId: string, cardId: string, key: string, userId: string) =>
  (added ? cardAssigneeAddedEventSchema : cardAssigneeRemovedEventSchema).parse({
    id: randomUUID(),
    type: added ? 'card.assignee.added' : 'card.assignee.removed',
    version: 1,
    actorId,
    projectId,
    aggregateType: 'card',
    aggregateId: cardId,
    payload: { key, userId },
    occurredAt: new Date()
  })

/**
 * Adds (assigned true) or removes one assignee of a card, writing card.assignee.added or card.assignee.removed in the
 * same transaction. Adding an assignee or removing a missing one changes nothing and writes no event. Returns the
 * card's assignees (user ids, first assigned first).
 * Throws CardNotFoundError for a card in a project the actor is not in, ProjectForbiddenError below the Member role, and
 * NotAssignableError when adding someone who is not an Owner or Member of the project (a Viewer, or an outsider).
 * Removing needs no such check, so an assignment left behind can always be cleared.
 */
export async function setCardAssignee(database: Pick<Database, 'transaction'>, actorId: string, key: string, userId: string, assigned: boolean) {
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

    let changed
    if (assigned) {
      // A share lock keeps the person from being demoted or removed between this check and the insert.
      const [member] = await transaction.select({ role: projectMember.role }).from(projectMember)
        .where(and(eq(projectMember.projectId, owned.projectId), eq(projectMember.userId, userId)))
        .for('share')
      if (!member || !roleAllows(member.role, 'member')) throw new NotAssignableError()
      changed = await transaction.insert(cardAssignee).values({ projectId: owned.projectId, cardId: owned.id, userId })
        .onConflictDoNothing().returning({ userId: cardAssignee.userId })
    } else {
      changed = await transaction.delete(cardAssignee)
        .where(and(eq(cardAssignee.cardId, owned.id), eq(cardAssignee.userId, userId)))
        .returning({ userId: cardAssignee.userId })
    }
    if (changed.length > 0) {
      await transaction.insert(domainEvent).values(assigneeEvent(assigned, actorId, owned.projectId, owned.id, key, userId))
    }

    const rows = await transaction.select({ userId: cardAssignee.userId }).from(cardAssignee)
      .where(eq(cardAssignee.cardId, owned.id))
      .orderBy(cardAssignee.createdAt, cardAssignee.userId)
    return rows.map(row => row.userId)
  })
}

/**
 * Takes a person off every card of the project, with a card.assignee.removed event each. The services call it before a
 * person leaves the project or drops to Viewer; `actorId` is who made the change. The person's membership row is locked
 * first, so an assignment being made at this moment finishes before it and is cleared too.
 */
export async function unassignPerson(transaction: Transaction, actorId: string, projectId: string, userId: string) {
  await transaction.select({ userId: projectMember.userId }).from(projectMember)
    .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId)))
    .for('update')
  const rows = await transaction.select({ cardId: card.id, number: card.number, prefix: project.prefix }).from(cardAssignee)
    .innerJoin(card, eq(card.id, cardAssignee.cardId))
    .innerJoin(project, eq(project.id, card.projectId))
    .where(and(eq(cardAssignee.projectId, projectId), eq(cardAssignee.userId, userId)))
  if (rows.length === 0) return
  await transaction.delete(cardAssignee).where(and(eq(cardAssignee.projectId, projectId), eq(cardAssignee.userId, userId)))
  await transaction.insert(domainEvent).values(rows.map(row =>
    assigneeEvent(false, actorId, projectId, row.cardId, `${row.prefix}-${row.number}`, userId)))
}
