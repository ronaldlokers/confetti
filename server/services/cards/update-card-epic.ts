import { randomUUID } from 'node:crypto'

import { and, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { requireProjectRole } from '#server/services/projects/project-access'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { cardKeySchema, updateCardEpicSchema, type UpdateCardEpicInput } from '#shared/contracts/card'
import { cardUpdatedEventSchema } from '#shared/events/card'
import { getCard } from './get-card'
import { CardNotFoundError } from './update-card'
import { assertNotArchived } from './archive-card'
import { assertEpicAllowed } from './card-type'

export class CardEpicValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CardEpicValidationError'
  }
}

/** The id of an epic of this project, or a validation error when the key is not one. */
export async function resolveEpicId(
  transaction: Pick<Database, 'select'>,
  projectId: string,
  prefix: string,
  epicKey: string,
  currentEpicId: string | null = null
) {
  const epicSeparator = epicKey.lastIndexOf('-')
  const [epic] = epicKey.slice(0, epicSeparator) === prefix
    ? await transaction.select({ id: card.id, archivedAt: card.archivedAt }).from(card).where(and(
        eq(card.projectId, projectId),
        eq(card.type, 'epic'),
        eq(card.number, Number(epicKey.slice(epicSeparator + 1)))
      )).limit(1)
    : []

  if (!epic) throw new CardEpicValidationError('Epic not found in this project')
  // An issue already linked keeps its archived epic; no one can link to one.
  if (epic.archivedAt && epic.id !== currentEpicId) throw new CardEpicValidationError('Epic is archived')
  return epic.id
}

export async function updateCardEpic(database: Pick<Database, 'transaction'>, actorId: string, key: string, input: UpdateCardEpicInput) {
  const { epicKey } = updateCardEpicSchema.parse(input)
  if (!cardKeySchema.safeParse(key).success) throw new CardNotFoundError()
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  return database.transaction(async (transaction) => {
    const ownedProject = await requireProjectRole(transaction, actorId, { prefix }, 'member')
    if (!ownedProject) throw new CardNotFoundError()

    // Take the project lock before row locks, matching the backlog/board reorder paths.
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${ownedProject.id}))`)

    const [existing] = await transaction.select().from(card)
      .where(and(eq(card.projectId, ownedProject.id), eq(card.number, number)))
      .limit(1)
      .for('update')

    if (!existing) throw new CardNotFoundError()
    assertNotArchived(existing)
    await assertProjectNotArchived(transaction, existing.projectId)
    if (existing.type !== 'issue') {
      throw new CardEpicValidationError('Only issues can be assigned to an epic')
    }

    const epicId = epicKey === null ? null : await resolveEpicId(transaction, existing.projectId, prefix, epicKey, existing.epicId)

    if (existing.epicId !== epicId) {
      await assertEpicAllowed(transaction, existing.projectId, existing.typeId, epicId)
      let previousEpicKey = null
      if (existing.epicId) {
        const [previousEpic] = await transaction.select({ number: card.number }).from(card)
          .where(and(eq(card.projectId, ownedProject.id), eq(card.id, existing.epicId)))
          .limit(1)
        if (!previousEpic) throw new CardEpicValidationError('Previous epic not found in this project')
        previousEpicKey = `${prefix}-${previousEpic.number}`
      }
      const now = new Date()
      await transaction.update(card).set({ epicId, updatedAt: now }).where(eq(card.id, existing.id))
      await transaction.insert(domainEvent).values(cardUpdatedEventSchema.parse({
        id: randomUUID(),
        type: 'card.updated',
        version: 1,
        actorId,
        projectId: existing.projectId,
        aggregateType: 'card',
        aggregateId: existing.id,
        payload: { key, previous: { epicKey: previousEpicKey }, changes: { epicKey } },
        occurredAt: now
      }))
    }

    const result = await getCard(transaction, key, actorId)
    if (!result) throw new CardNotFoundError()
    return result
  })
}
