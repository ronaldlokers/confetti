import { randomUUID } from 'node:crypto'

import { and, eq, isNull } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardType } from '#server/database/schema/card-type'
import { domainEvent } from '#server/database/schema/domain-event'
import { section } from '#server/database/schema/section'
import { allowsParent } from '#shared/constants/card'
import { cardUpdatedEventSchema } from '#shared/events/card'
import { CardParentError, CardTypeNotFoundError } from './card-type'
import { defaultStatusId, withStatus } from './card-status'
import { notifyCardChange } from './notify'
import { resolveEpicId } from './update-card-epic'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type Card = typeof card.$inferSelect & { status: string, statusName: string }

/** The links of the card, above or below, do not fit the wanted type. */
export class CardTypeChangeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CardTypeChangeError'
  }
}

/**
 * Gives a card another type, of any level. Key, custom field values and history stay; what the new level cannot
 * hold is cleared. Call it inside updateCard, which has locked the project and checked access.
 * `parentKey` is the new epic (Main) or issue (Step); left out, a card that stays on its level keeps its parent.
 */
export async function changeCardType(
  transaction: Transaction,
  actorId: string,
  existing: Card,
  key: string,
  input: { cardTypeId: string, parentKey?: string | null }
) {
  const { projectId } = existing
  const prefix = key.slice(0, key.lastIndexOf('-'))
  const [type] = await transaction.select().from(cardType)
    .where(and(eq(cardType.projectId, projectId), eq(cardType.id, input.cardTypeId), isNull(cardType.archivedAt)))
  if (!type) throw new CardTypeNotFoundError()

  const levelChanged = type.level !== existing.type
  if (type.id === existing.typeId && input.parentKey === undefined) return { ...existing, ...await withStatus(transaction, existing), key }

  // Children first: a card cannot leave the level they hang under, or take a type they may not hang under.
  const children = await transaction.select({ parentTypeIds: cardType.parentTypeIds, name: cardType.name })
    .from(card).innerJoin(cardType, eq(cardType.id, card.typeId))
    .where(and(eq(card.projectId, projectId), existing.type === 'epic' ? eq(card.epicId, existing.id) : eq(card.parentCardId, existing.id)))
  if (levelChanged && children.length) {
    throw new CardTypeChangeError(`Move or delete its ${existing.type === 'epic' ? 'issues' : 'tasks'} first.`)
  }
  // Children that already break a rule set later do not count.
  const stranded = children.find(child => allowsParent(child, existing.typeId) && !allowsParent(child, type.id))
  if (stranded) throw new CardTypeChangeError(`A ${stranded.name} card cannot be under a ${type.name} card.`)

  const oldParentId = existing.parentCardId ?? existing.epicId
  const [oldParent] = oldParentId
    ? await transaction.select({ number: card.number }).from(card).where(eq(card.id, oldParentId))
    : []
  const oldParentKey = oldParent ? `${prefix}-${oldParent.number}` : null
  const parentKey = input.parentKey !== undefined ? input.parentKey : levelChanged ? null : oldParentKey

  let parent: { id: string, typeId: string } | undefined
  if (parentKey) {
    if (type.level === 'epic') throw new CardTypeChangeError(`A ${type.name} card has no parent.`)
    const level = type.level === 'task' ? 'issue' : 'epic'
    const id = level === 'epic'
      ? await resolveEpicId(transaction, projectId, prefix, parentKey, existing.epicId)
      : undefined
    const number = parentKey.slice(0, parentKey.lastIndexOf('-')) === prefix ? Number(parentKey.slice(parentKey.lastIndexOf('-') + 1)) : 0
    const [found] = await transaction.select({ id: card.id, typeId: card.typeId, archivedAt: card.archivedAt }).from(card)
      .where(and(eq(card.projectId, projectId), eq(card.type, level), id ? eq(card.id, id) : eq(card.number, number)))
    // An archived parent the card already has may stay.
    if (!found || found.id === existing.id || (found.archivedAt && found.id !== oldParentId)) {
      throw new CardTypeChangeError('Parent not found in this project.')
    }
    parent = found
  }
  if (type.level === 'task' && !parent) throw new CardParentError(`A ${type.name} card needs an issue as its parent.`)
  if (type.level === 'issue' && !parent && type.parentRequired) throw new CardParentError(`A ${type.name} card needs an epic.`)
  if (parent && !allowsParent(type, parent.typeId)) throw new CardParentError(`A ${type.name} card cannot be under this parent's type.`)

  // Steps live in the inbox, as createTask leaves them; an issue made from one joins its old parent's section.
  let backlogSection = existing.backlogSection
  if (levelChanged) {
    backlogSection = 'inbox'
    if (existing.parentCardId && type.level === 'issue') {
      const [home] = await transaction.select({ key: section.key, sprintState: section.sprintState })
        .from(card).innerJoin(section, and(eq(section.projectId, card.projectId), eq(section.key, card.backlogSection)))
        .where(eq(card.id, existing.parentCardId))
      if (home && home.sprintState !== 'completed') backlogSection = home.key
    }
  }

  const now = new Date()
  const [row] = await transaction.update(card).set({
    type: type.level,
    typeId: type.id,
    parentCardId: type.level === 'task' ? parent!.id : null,
    epicId: type.level === 'issue' ? parent?.id ?? null : null,
    estimate: type.level === 'issue' ? existing.estimate : null,
    priority: type.level === 'epic' ? null : existing.priority,
    // An epic's status cannot be set, so it starts where a new one does.
    ...(type.level === 'epic' && levelChanged ? { statusId: await defaultStatusId(transaction, projectId) } : {}),
    backlogSection,
    updatedAt: now
  }).where(eq(card.id, existing.id)).returning()
  const updated = await withStatus(transaction, row!)

  const [oldType] = await transaction.select({ name: cardType.name }).from(cardType).where(eq(cardType.id, existing.typeId))
  const previous: Record<string, unknown> = { cardTypeName: oldType!.name }
  const changes: Record<string, unknown> = { cardTypeName: type.name }
  const record = (field: string, from: unknown, to: unknown) => {
    if (from === to) return
    previous[field] = from
    changes[field] = to
  }
  record('estimate', existing.estimate, updated.estimate)
  record('priority', existing.priority, updated.priority)
  record('epicKey', existing.epicId ? oldParentKey : null, updated.epicId ? parentKey : null)
  record('parentKey', existing.parentCardId ? oldParentKey : null, updated.parentCardId ? parentKey : null)
  if (existing.statusId !== updated.statusId) {
    for (const [target, from] of [[previous, existing], [changes, updated]] as const) {
      Object.assign(target, { status: from.status, statusId: from.statusId, statusName: from.statusName })
    }
  }
  const event = cardUpdatedEventSchema.parse({
    id: randomUUID(),
    type: 'card.updated',
    version: 1,
    actorId,
    projectId,
    aggregateType: 'card',
    aggregateId: existing.id,
    payload: { key, previous, changes },
    occurredAt: now
  })
  await transaction.insert(domainEvent).values(event)
  await notifyCardChange(transaction, existing.id, [event])

  return { ...updated, key }
}
