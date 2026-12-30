import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'

import type { Database } from '#server/database'
import { cardReminder } from '#server/database/schema/card-reminder'
import { customField, customFieldOption } from '#server/database/schema/custom-field'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { CUSTOM_FIELD_MAX_FIELDS, CUSTOM_FIELD_MAX_ON_CARD } from '#shared/constants/project'
import {
  customFieldCreateInputSchema,
  customFieldUpdateInputSchema,
  type CustomFieldCreateInput,
  type CustomFieldResponse,
  type CustomFieldUpdateInput
} from '#shared/contracts/custom-field'
import {
  customFieldArchivedEventSchema,
  customFieldCreatedEventSchema,
  customFieldRestoredEventSchema,
  customFieldUpdatedEventSchema
} from '#shared/events/custom-field'
import { syncRelativeReminders } from '../cards/reminder-schedule'

export class CustomFieldNameConflictError extends Error {
  constructor() {
    super('A custom field with this name already exists')
    this.name = 'CustomFieldNameConflictError'
  }
}

/** Input that is valid on its own but not for this project or field, such as a currency for a text field. */
export class CustomFieldInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CustomFieldInputError'
  }
}

type Reader = Pick<Database, 'select'>
type Option = { id: string, name: string }

/** The project's fields, active ones first, in position order, each with its options in position order. */
async function selectFields(database: Reader, projectId: string, where: SQL | undefined): Promise<CustomFieldResponse[]> {
  const fields = await database
    .select({
      id: customField.id,
      name: customField.name,
      type: customField.type,
      currency: customField.currency,
      rangeOf: customField.rangeOf,
      archived: sql<boolean>`${customField.archivedAt} is not null`,
      showOnCard: customField.showOnCard
    })
    .from(customField)
    .where(and(eq(customField.projectId, projectId), where))
    .orderBy(asc(sql`${customField.archivedAt} is not null`), asc(customField.position), asc(customField.id))
  if (fields.length === 0) return []

  const options = await database
    .select({ id: customFieldOption.id, name: customFieldOption.name, fieldId: customFieldOption.fieldId })
    .from(customFieldOption)
    .where(inArray(customFieldOption.fieldId, fields.map(field => field.id)))
    .orderBy(asc(customFieldOption.position), asc(customFieldOption.id))

  return fields.map(field => ({
    ...field,
    options: options.filter(option => option.fieldId === field.id).map(({ id, name }) => ({ id, name }))
  }))
}

/**
 * Fields of an owned project in project order, archived ones only on request and then after the active ones;
 * undefined when the project is not the owner's.
 */
export async function listCustomFields(database: Reader, projectId: string, ownerId: string, includeArchived = false): Promise<CustomFieldResponse[] | undefined> {
  if (!await requireProjectRole(database, ownerId, { id: projectId }, 'viewer')) return undefined
  return selectFields(database, projectId, includeArchived ? undefined : isNull(customField.archivedAt))
}

type Stats = { active: number, last: number }

/** Active field count and highest position of the project, archived fields included in the position. */
async function fieldStats(database: Reader, projectId: string): Promise<Stats> {
  const [stats] = await database
    .select({
      active: sql<number>`count(*) filter (where ${customField.archivedAt} is null)`.mapWith(Number),
      last: sql<number>`coalesce(max(${customField.position}), 0)`.mapWith(Number)
    })
    .from(customField)
    .where(eq(customField.projectId, projectId))
  return stats!
}

function assertRoomForOneMore(stats: Stats) {
  if (stats.active >= CUSTOM_FIELD_MAX_FIELDS) {
    throw new CustomFieldInputError(`A project can have at most ${CUSTOM_FIELD_MAX_FIELDS} custom fields`)
  }
}

// pg reports the violated constraint; drizzle wraps the driver error in `cause`.
async function rethrowConflict<T>(write: Promise<T>) {
  try {
    return await write
  } catch (error) {
    const cause = (error as { cause?: unknown })?.cause ?? error
    const { code, constraint } = (cause ?? {}) as { code?: string, constraint?: string }
    if (code === '23505' && constraint === 'custom_field_project_id_name_unique') throw new CustomFieldNameConflictError()
    throw error
  }
}

/**
 * Adds a field at the end of the project's order and writes custom_field.created in one transaction. Undefined when
 * the project is not the owner's. Throws CustomFieldNameConflictError for a taken name (archived fields included) and
 * CustomFieldInputError when the project already has the maximum of active fields.
 */
export async function createCustomField(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, input: CustomFieldCreateInput): Promise<CustomFieldResponse | undefined> {
  const parsed = customFieldCreateInputSchema.parse(input)
  const currency = parsed.type === 'currency' || parsed.type === 'range' ? parsed.currency ?? null : null
  const rangeOf = parsed.type === 'range' ? parsed.rangeOf : null

  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner')) return undefined
    // Also takes the per-project lock, so concurrent creates cannot both pass the limit or share a position.
    await assertProjectNotArchived(transaction, projectId)

    const stats = await fieldStats(transaction, projectId)
    assertRoomForOneMore(stats)

    const [created] = await rethrowConflict(transaction.insert(customField)
      .values({ projectId, name: parsed.name, type: parsed.type, currency, rangeOf, position: stats.last + 1 })
      .returning({ id: customField.id }))
    const options: Option[] = parsed.type === 'single_select'
      ? await transaction.insert(customFieldOption)
          .values(parsed.options.map((option, index) => ({ fieldId: created!.id, name: option.name, position: index + 1 })))
          .returning({ id: customFieldOption.id, name: customFieldOption.name })
      : []

    const payload = { name: parsed.name, type: parsed.type, currency, rangeOf, options }
    await transaction.insert(domainEvent).values(customFieldCreatedEventSchema.parse({
      id: randomUUID(),
      type: 'custom_field.created',
      version: 1,
      actorId,
      projectId,
      aggregateType: 'custom_field',
      aggregateId: created!.id,
      payload,
      occurredAt: new Date()
    }))

    return { id: created!.id, ...payload, archived: false, showOnCard: false }
  })
}

/** Rewrites a single select's options to `next` (in order) and returns the resulting list with ids. */
async function replaceOptions(transaction: Pick<Database, 'select' | 'insert' | 'update' | 'delete'>, fieldId: string, current: Option[], next: { id?: string, name: string }[]): Promise<Option[]> {
  const keptIds = new Set(next.flatMap(option => option.id ?? []))
  const removed = current.filter(option => !keptIds.has(option.id)).map(option => option.id)
  if (removed.length > 0) await transaction.delete(customFieldOption).where(inArray(customFieldOption.id, removed))

  // The name index is checked row by row, so swapping two names needs a unique stand-in first: the option's id.
  const renamed = next.filter(option => option.id && current.find(existing => existing.id === option.id)!.name !== option.name)
  for (const option of renamed) {
    await transaction.update(customFieldOption).set({ name: option.id! }).where(eq(customFieldOption.id, option.id!))
  }

  const result: Option[] = []
  for (const [index, option] of next.entries()) {
    if (option.id) {
      await transaction.update(customFieldOption).set({ name: option.name, position: index + 1 }).where(eq(customFieldOption.id, option.id))
      result.push({ id: option.id, name: option.name })
    } else {
      const [added] = await transaction.insert(customFieldOption)
        .values({ fieldId, name: option.name, position: index + 1 })
        .returning({ id: customFieldOption.id, name: customFieldOption.name })
      result.push(added!)
    }
  }
  return result
}

/**
 * Renames a field, changes a currency field's currency, replaces a single select's options, shows it on board cards
 * or not, or archives or restores it (archiving takes it off cards), writing custom_field.updated, custom_field.archived or custom_field.restored in the same transaction. Only what
 * changes is written; an unchanged request writes no event. A restored field moves to the end of the active order.
 * Undefined when the project is not the owner's or has no such field. Throws CustomFieldNameConflictError on a taken
 * name and CustomFieldInputError for a currency or options the field's type does not have, an unknown option id, or
 * a restore past the active field limit, or showing an archived field, or one past CUSTOM_FIELD_MAX_ON_CARD, on cards.
 */
export async function updateCustomField(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, fieldId: string, input: CustomFieldUpdateInput): Promise<CustomFieldResponse | undefined> {
  const { name, currency, options, archived, showOnCard } = customFieldUpdateInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner')) return undefined
    await assertProjectNotArchived(transaction, projectId)
    // Card and reminder writes hold this lock: archiving must not cross one that reads the field.
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)

    const [existing] = await transaction.select().from(customField)
      .where(and(eq(customField.projectId, projectId), eq(customField.id, fieldId)))
      .for('update')
    if (!existing) return undefined
    if (currency !== undefined && existing.type !== 'currency' && existing.rangeOf !== 'currency') throw new CustomFieldInputError('Only currency fields and currency ranges have a currency')
    if (options !== undefined && existing.type !== 'single_select') throw new CustomFieldInputError('Only single-select fields have options')

    const changes: { name?: string, currency?: string, options?: Option[], showOnCard?: boolean } = {}
    const previous: typeof changes = {}
    if (name !== undefined && name !== existing.name) [changes.name, previous.name] = [name, existing.name]
    if (currency !== undefined && currency !== existing.currency) [changes.currency, previous.currency] = [currency, existing.currency!]

    if (changes.name !== undefined || changes.currency !== undefined) {
      await rethrowConflict(transaction.update(customField)
        .set({ name: changes.name, currency: changes.currency })
        .where(eq(customField.id, fieldId)))
    }

    if (options !== undefined) {
      const current = await transaction.select({ id: customFieldOption.id, name: customFieldOption.name })
        .from(customFieldOption)
        .where(eq(customFieldOption.fieldId, fieldId))
        .orderBy(asc(customFieldOption.position), asc(customFieldOption.id))
      const currentIds = new Set(current.map(option => option.id))
      if (options.some(option => option.id && !currentIds.has(option.id))) throw new CustomFieldInputError('Unknown option')

      const unchanged = options.length === current.length && options.every((option, index) => option.id === current[index]!.id && option.name === current[index]!.name)
      if (!unchanged) [changes.options, previous.options] = [await replaceOptions(transaction, fieldId, current, options), current]
    }

    const toggle = archived === undefined || archived === (existing.archivedAt !== null) ? undefined : archived
    if (showOnCard !== undefined && showOnCard !== existing.showOnCard && toggle !== true) {
      if (showOnCard) {
        if (existing.archivedAt && toggle !== false) throw new CustomFieldInputError('Archived fields cannot show on cards')
        // Locks the project, so two fields turned on at once cannot both pass the count.
        await transaction.select({ id: project.id }).from(project).where(eq(project.id, projectId)).for('update')
        const [shown] = await transaction.select({ count: sql<number>`count(*)`.mapWith(Number) }).from(customField)
          .where(and(eq(customField.projectId, projectId), isNull(customField.archivedAt), eq(customField.showOnCard, true)))
        if (shown!.count >= CUSTOM_FIELD_MAX_ON_CARD) {
          throw new CustomFieldInputError(`At most ${CUSTOM_FIELD_MAX_ON_CARD} custom fields can show on cards`)
        }
      }
      [changes.showOnCard, previous.showOnCard] = [showOnCard, existing.showOnCard]
      await transaction.update(customField).set({ showOnCard }).where(eq(customField.id, fieldId))
    }
    if (toggle === true) {
      await transaction.update(customField).set({ archivedAt: new Date(), showOnCard: false }).where(eq(customField.id, fieldId))
    } else if (toggle === false) {
      const stats = await fieldStats(transaction, projectId)
      assertRoomForOneMore(stats)
      await transaction.update(customField).set({ archivedAt: null, position: stats.last + 1 }).where(eq(customField.id, fieldId))
    }

    if (toggle !== undefined) await syncRelativeReminders(transaction, eq(cardReminder.dateFieldId, fieldId))

    const event = { version: 1, actorId, projectId, aggregateType: 'custom_field', aggregateId: fieldId, occurredAt: new Date() }
    const currentName = changes.name ?? existing.name
    if (Object.keys(changes).length > 0) {
      await transaction.insert(domainEvent).values(customFieldUpdatedEventSchema.parse({
        ...event,
        id: randomUUID(),
        type: 'custom_field.updated',
        payload: { name: currentName, changes, previous }
      }))
    }
    if (toggle !== undefined) {
      const schema = toggle ? customFieldArchivedEventSchema : customFieldRestoredEventSchema
      await transaction.insert(domainEvent).values(schema.parse({
        ...event,
        id: randomUUID(),
        type: toggle ? 'custom_field.archived' : 'custom_field.restored',
        payload: { name: currentName }
      }))
    }

    const [updated] = await selectFields(transaction, projectId, eq(customField.id, fieldId))
    return updated
  })
}

/**
 * Puts the project's active fields in the given order; `ids` must list every active field once. Archived fields keep
 * their place after the active ones. Undefined when the project is not the owner's; CustomFieldInputError otherwise.
 */
export async function reorderCustomFields(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, ids: string[]): Promise<CustomFieldResponse[] | undefined> {
  return database.transaction(async (transaction) => {
    if (!await requireProjectRole(transaction, actorId, { id: projectId }, 'owner')) return undefined
    await assertProjectNotArchived(transaction, projectId)

    const active = await transaction.select({ id: customField.id }).from(customField)
      .where(and(eq(customField.projectId, projectId), isNull(customField.archivedAt)))
    const activeIds = new Set(active.map(field => field.id))
    if (ids.length !== activeIds.size || new Set(ids).size !== ids.length || !ids.every(id => activeIds.has(id))) {
      throw new CustomFieldInputError('List every active custom field of the project once')
    }

    for (const [index, id] of ids.entries()) {
      await transaction.update(customField).set({ position: index + 1 }).where(eq(customField.id, id))
    }
    return selectFields(transaction, projectId, isNull(customField.archivedAt))
  })
}
