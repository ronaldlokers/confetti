import { randomUUID } from 'node:crypto'

import { and, eq, sql } from 'drizzle-orm'

import { assertUnblocked } from './card-links'
import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardReminder } from '#server/database/schema/card-reminder'
import { domainEvent } from '#server/database/schema/domain-event'
import { requireProjectRole } from '#server/services/projects/project-access'
import { section } from '#server/database/schema/section'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { assertNotArchived } from './archive-card'
import { replaceCardAssignees } from './card-assignees'
import { setCardCustomFields } from './card-custom-fields'
import { syncRelativeReminders } from './reminder-schedule'
import { moveCard } from './move-card'
import { addedMentions, notifyCardChange } from './notify'
import type { UpdateCardInput } from '#shared/contracts/card'
import { updateCardSchema } from '#shared/contracts/card'
import { cardUpdatedEventSchema } from '#shared/events/card'
import { cardColumns, resolveStatus, withStatus } from './card-status'
import { changeCardType } from './change-card-type'
import { resolveMainTypeId } from './card-type'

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

export class InvalidCustomFieldsError extends Error {
  constructor() {
    super('Only issues can have custom field values')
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
    const ownedProject = await requireProjectRole(transaction, actorId, { prefix }, 'member')
    if (!ownedProject) throw new CardNotFoundError()

    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${ownedProject.id}))`)

    const [existing] = await transaction
      .select(cardColumns)
      .from(card)
      .where(and(eq(card.projectId, ownedProject.id), eq(card.number, number)))
      .limit(1)
      .for('update')

    if (!existing) {
      throw new CardNotFoundError()
    }

    assertNotArchived(existing)
    await assertProjectNotArchived(transaction, existing.projectId)

    if (values.cardTypeId !== undefined) {
      return changeCardType(transaction, actorId, existing, key, { cardTypeId: values.cardTypeId, parentKey: values.parentKey })
    }

    if (existing.type === 'epic' && values.status !== undefined) {
      throw new EpicStatusUpdateError()
    }
    const status = values.status === undefined ? undefined : await resolveStatus(transaction, existing.projectId, values.status)
    await assertUnblocked(transaction, existing, status?.category)

    if (existing.type !== 'issue' && values.estimate !== undefined) {
      throw new InvalidEstimateError()
    }

    if (existing.type !== 'issue' && values.issueKind !== undefined) {
      throw new InvalidIssueKindError()
    }

    if (existing.type === 'epic' && values.priority !== undefined) {
      throw new InvalidPriorityError()
    }

    if (existing.type !== 'issue' && values.customFields !== undefined) {
      throw new InvalidCustomFieldsError()
    }

    const fields = (['estimate', 'dueDate', 'priority', 'issueKind', 'title', 'description'] as const)
      .filter(field => values[field] !== undefined && values[field] !== existing[field])
    const statusChanged = status !== undefined && status.id !== existing.statusId
    const typeId = fields.includes('issueKind') ? await resolveMainTypeId(transaction, existing.projectId, { kind: values.issueKind! }) : undefined
    const now = new Date()
    const assigneeEvents = values.assigneeIds
      ? await replaceCardAssignees(transaction, actorId, { id: existing.id, projectId: existing.projectId, key }, values.assigneeIds)
      : []
    const customFieldsChanged = await setCardCustomFields(transaction, actorId, { id: existing.id, projectId: existing.projectId, key }, values.customFields ?? {}, now)

    if (!fields.length && !statusChanged) await notifyCardChange(transaction, existing.id, assigneeEvents)
    if (!fields.length && !statusChanged && !customFieldsChanged) {
      return { ...existing, key }
    }

    const [updatedRow] = await transaction
      .update(card)
      .set({
        ...Object.fromEntries(fields.filter(field => field !== 'issueKind').map(field => [field, values[field]])),
        ...(typeId ? { typeId } : {}),
        ...(statusChanged ? { statusId: status.id } : {}),
        updatedAt: now
      })
      .where(eq(card.id, existing.id))
      .returning()

    if (!updatedRow) {
      throw new CardNotFoundError()
    }
    const updated = await withStatus(transaction, updatedRow)
    if (fields.includes('dueDate') || customFieldsChanged) await syncRelativeReminders(transaction, eq(cardReminder.cardId, existing.id))
    // Custom field changes have their own events; only touch updatedAt for them.
    if (!fields.length && !statusChanged) return { ...updated, key }

    const previous = {
      ...Object.fromEntries(fields.map(field => [field, existing[field]])),
      ...(statusChanged ? { status: existing.status, statusId: existing.statusId, statusName: existing.statusName } : {})
    }
    const changes = {
      ...Object.fromEntries(fields.map(field => [field, updated[field]])),
      ...(statusChanged ? { status: updated.status, statusId: updated.statusId, statusName: updated.statusName } : {})
    }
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
    await notifyCardChange(transaction, updated.id, [event, ...assigneeEvents], addedMentions(updated.description, existing.description))

    if (existing.type === 'issue' && existing.status === 'done' && updated.status !== 'done') {
      const [past] = await transaction.select({ id: section.id }).from(section)
        .where(and(eq(section.projectId, updated.projectId), eq(section.key, updated.backlogSection), eq(section.sprintState, 'completed')))
      if (past) return moveCard(transaction, actorId, key, { backlogSection: 'inbox', beforeCardKey: null })
    }
    return { ...updated, key }
  })
}
