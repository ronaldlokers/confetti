import { randomUUID } from 'node:crypto'

import { and, asc, count, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardType } from '#server/database/schema/card-type'
import { domainEvent } from '#server/database/schema/domain-event'
import { parentColumns } from '#server/services/cards/card-type'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import {
  cardTypeCreateInputSchema, cardTypeUpdateInputSchema,
  type CardTypeCreateInput, type CardTypeResponse, type CardTypeUpdateInput
} from '#shared/contracts/card-type'
import {
  cardTypeArchivedEventSchema, cardTypeCreatedEventSchema, cardTypeDeletedEventSchema, cardTypeRestoredEventSchema,
  cardTypesReorderedEventSchema, cardTypeUpdatedEventSchema
} from '#shared/events/card-type'

export class CardTypeNameConflictError extends Error {
  constructor() {
    super('A card type with this name already exists')
    this.name = 'CardTypeNameConflictError'
  }
}

/** A change the project's card type rules refuse; the message says why. */
export class CardTypeRuleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CardTypeRuleError'
  }
}

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type TypeRow = typeof cardType.$inferSelect

const LEVEL_NAMES = { epic: 'Collections', issue: 'Main', task: 'Steps' } as const

async function selectCardTypes(database: Pick<Database, 'select'>, projectId: string): Promise<CardTypeResponse[]> {
  const rows = await database
    .select({
      id: cardType.id,
      level: cardType.level,
      name: cardType.name,
      pluralName: cardType.pluralName,
      icon: cardType.icon,
      color: cardType.color,
      description: cardType.description,
      archived: sql<boolean>`${cardType.archivedAt} is not null`,
      cardCount: count(card.id),
      ...parentColumns
    })
    .from(cardType)
    .leftJoin(card, eq(card.typeId, cardType.id))
    .where(eq(cardType.projectId, projectId))
    .groupBy(cardType.id)
    .orderBy(asc(cardType.position), asc(cardType.id))
  return rows as CardTypeResponse[]
}

/** The project's card types, archived ones only on request; undefined when the actor cannot see the project. */
export async function listProjectCardTypes(database: Pick<Database, 'select'>, projectId: string, actorId: string, includeArchived = false) {
  if (!await requireProjectRole(database, actorId, { id: projectId }, 'viewer')) return undefined
  const types = await selectCardTypes(database, projectId)
  return includeArchived ? types : types.filter(type => !type.archived)
}

// pg reports the violated constraint; drizzle wraps the driver error in `cause`.
async function rethrowConflict<T>(write: Promise<T>) {
  try {
    return await write
  } catch (error) {
    const cause = (error as { cause?: unknown })?.cause ?? error
    const { code, constraint } = (cause ?? {}) as { code?: string, constraint?: string }
    if (code === '23505' && constraint === 'card_type_project_id_name_unique') throw new CardTypeNameConflictError()
    throw error
  }
}

/**
 * The owner's live project with its types locked, so two changes cannot both take the last type of a level.
 * Undefined when the project is not the owner's.
 */
async function begin(transaction: Transaction, actorId: string, projectId: string) {
  if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner')) return undefined
  await assertProjectNotArchived(transaction, projectId)
  return transaction.select().from(cardType).where(eq(cardType.projectId, projectId)).orderBy(asc(cardType.position)).for('update')
}

function assertNotLastOfLevel(types: TypeRow[], type: TypeRow) {
  if (type.archivedAt || types.some(other => other.id !== type.id && other.level === type.level && !other.archivedAt)) return
  throw new CardTypeRuleError(`A project needs at least one ${LEVEL_NAMES[type.level]} card type.`)
}

const PARENT_LEVELS = { issue: 'epic', task: 'issue' } as const

/** The parent rules as they are stored: menu order, and null once every type of the level above is allowed. */
function parentValues(types: TypeRow[], type: TypeRow, input: Pick<CardTypeUpdateInput, 'parentTypeIds' | 'parentRequired'>) {
  if (input.parentTypeIds === undefined && input.parentRequired === undefined) return {}
  if (type.level === 'epic') throw new CardTypeRuleError('Collections types have no parent.')
  if (type.level === 'task' && input.parentRequired === false) throw new CardTypeRuleError('A step always needs a parent.')

  let parentTypeIds = input.parentTypeIds
  if (parentTypeIds) {
    const above = types.filter(other => other.level === PARENT_LEVELS[type.level as 'issue' | 'task']).map(other => other.id)
    if (!parentTypeIds.every(id => above.includes(id))) throw new CardTypeRuleError('A parent type must be a card type of the level above.')
    const allowed = above.filter(id => parentTypeIds!.includes(id))
    parentTypeIds = allowed.length === above.length ? null : allowed
  }
  // A step's is not stored: it is always required.
  const parentRequired = type.level === 'issue' ? input.parentRequired : undefined
  const list = parentTypeIds === undefined ? type.parentTypeIds : parentTypeIds
  if ((parentRequired ?? type.parentRequired) && list?.length === 0) throw new CardTypeRuleError('A required parent needs at least one allowed type.')
  return { parentTypeIds, parentRequired }
}

const eventFields = (actorId: string, projectId: string, aggregateId: string, aggregateType = 'card_type') =>
  ({ id: randomUUID(), version: 1, actorId, projectId, aggregateType, aggregateId, occurredAt: new Date() })

export async function createCardType(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: CardTypeCreateInput) {
  const { level, description = '', ...rest } = cardTypeCreateInputSchema.parse(input)
  return database.transaction(async (transaction) => {
    const types = await begin(transaction, actorId, projectId)
    if (!types) return undefined
    const values = { ...rest, description }
    const [created] = await rethrowConflict(transaction.insert(cardType)
      .values({ projectId, level, ...values, position: (types.at(-1)?.position ?? 0) + 1 }).returning({ id: cardType.id }))
    await transaction.insert(domainEvent).values(cardTypeCreatedEventSchema.parse({
      ...eventFields(actorId, projectId, created!.id), type: 'card_type.created', payload: { level, ...values }
    }))
    return { id: created!.id, level, ...values, archived: false, cardCount: 0, parentTypeIds: null, parentRequired: level === 'task' }
  })
}

/**
 * Edits, archives or restores a type; only what changes is written and gets an event.
 * Undefined when the project is not the owner's or has no such type.
 */
export async function updateCardType(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, typeId: string, input: CardTypeUpdateInput) {
  const { archived, parentTypeIds, parentRequired, ...fields } = cardTypeUpdateInputSchema.parse(input)
  return database.transaction(async (transaction) => {
    const types = await begin(transaction, actorId, projectId)
    const existing = types?.find(type => type.id === typeId)
    if (!types || !existing) return undefined

    const values = { ...fields, ...parentValues(types, existing, { parentTypeIds, parentRequired }) }
    const changed = (Object.keys(values) as (keyof typeof values)[])
      .filter(field => values[field] !== undefined && JSON.stringify(values[field]) !== JSON.stringify(existing[field]))
    const changes = Object.fromEntries(changed.map(field => [field, values[field]]))
    const toggle = archived === undefined || archived === (existing.archivedAt !== null) ? undefined : archived
    if (toggle) assertNotLastOfLevel(types, existing)

    if (changed.length > 0 || toggle !== undefined) {
      await rethrowConflict(transaction.update(cardType)
        .set({ ...changes, ...(toggle === undefined ? {} : { archivedAt: toggle ? new Date() : null }) })
        .where(eq(cardType.id, typeId)))
    }

    const name = values.name ?? existing.name
    if (changed.length > 0) {
      const previous = Object.fromEntries(changed.map(field => [field, existing[field]]))
      await transaction.insert(domainEvent).values(cardTypeUpdatedEventSchema.parse({
        ...eventFields(actorId, projectId, typeId), type: 'card_type.updated', payload: { name, changes, previous }
      }))
    }
    if (toggle !== undefined) {
      const schema = toggle ? cardTypeArchivedEventSchema : cardTypeRestoredEventSchema
      await transaction.insert(domainEvent).values(schema.parse({
        ...eventFields(actorId, projectId, typeId), type: toggle ? 'card_type.archived' : 'card_type.restored', payload: { name }
      }))
    }

    return (await selectCardTypes(transaction, projectId)).find(type => type.id === typeId)
  })
}

/** Deletes a type no card has, archived cards included. Undefined when the project is not the owner's or has no such type. */
export async function deleteCardType(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, typeId: string) {
  return database.transaction(async (transaction) => {
    const types = await begin(transaction, actorId, projectId)
    const existing = types?.find(type => type.id === typeId)
    if (!types || !existing) return undefined
    const [held] = await transaction.select({ total: count() }).from(card).where(eq(card.typeId, typeId))
    if (held?.total) throw new CardTypeRuleError('Cards have this type. Archive it instead.')
    assertNotLastOfLevel(types, existing)

    await transaction.delete(cardType).where(eq(cardType.id, typeId))
    // A list that named only this type allows them all again, rather than none.
    await transaction.update(cardType)
      .set({ parentTypeIds: sql`nullif(array_remove(${cardType.parentTypeIds}, ${typeId}::uuid), '{}')` })
      .where(and(eq(cardType.projectId, projectId), sql`${typeId}::uuid = any(${cardType.parentTypeIds})`))
    await transaction.insert(domainEvent).values(cardTypeDeletedEventSchema.parse({
      ...eventFields(actorId, projectId, typeId), type: 'card_type.deleted', payload: { name: existing.name }
    }))
    return true
  })
}

/** Puts the types in the given order; `ids` must list every type of the project once. Undefined when not the owner's. */
export async function reorderCardTypes(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, ids: string[]) {
  return database.transaction(async (transaction) => {
    const types = await begin(transaction, actorId, projectId)
    if (!types) return undefined
    if (ids.length !== types.length || new Set(ids).size !== ids.length || !types.every(type => ids.includes(type.id))) {
      throw new CardTypeRuleError('List every card type of the project once.')
    }
    if (types.every((type, index) => type.id === ids[index])) return true
    for (const [index, id] of ids.entries()) {
      await transaction.update(cardType).set({ position: index + 1 }).where(eq(cardType.id, id))
    }
    await transaction.insert(domainEvent).values(cardTypesReorderedEventSchema.parse({
      ...eventFields(actorId, projectId, projectId, 'project'), type: 'card_type.reordered', payload: { ids }
    }))
    return true
  })
}
