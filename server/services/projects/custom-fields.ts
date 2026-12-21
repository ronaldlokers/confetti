import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'

import type { Database } from '#server/database'
import { customField, customFieldOption } from '#server/database/schema/custom-field'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { CUSTOM_FIELD_MAX_FIELDS } from '#shared/constants/project'
import {
  customFieldCreateInputSchema,
  customFieldUpdateInputSchema,
  type CustomFieldCreateInput,
  type CustomFieldResponse,
  type CustomFieldUpdateInput
} from '#shared/contracts/custom-field'
import { customFieldCreatedEventSchema, customFieldUpdatedEventSchema } from '#shared/events/custom-field'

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

async function ownsProject(database: Reader, projectId: string, ownerId: string) {
  const [owned] = await database.select({ id: project.id }).from(project)
    .where(and(eq(project.id, projectId), eq(project.ownerId, ownerId))).limit(1)
  return Boolean(owned)
}

/** The project's fields in position order, each with its options in position order. */
async function selectFields(database: Reader, projectId: string, where: SQL | undefined): Promise<CustomFieldResponse[]> {
  const fields = await database
    .select({
      id: customField.id,
      name: customField.name,
      type: customField.type,
      currency: customField.currency,
      archived: sql<boolean>`${customField.archivedAt} is not null`
    })
    .from(customField)
    .where(and(eq(customField.projectId, projectId), where))
    .orderBy(asc(customField.position), asc(customField.id))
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

/** Active fields of an owned project in project order; undefined when the project is not the owner's. */
export async function listCustomFields(database: Reader, projectId: string, ownerId: string): Promise<CustomFieldResponse[] | undefined> {
  if (!await ownsProject(database, projectId, ownerId)) return undefined
  return selectFields(database, projectId, isNull(customField.archivedAt))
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
  const currency = parsed.type === 'currency' ? parsed.currency : null

  return database.transaction(async (transaction) => {
    if (!await ownsProject(transaction, projectId, actorId)) return undefined
    // Also takes the per-project lock, so concurrent creates cannot both pass the limit or share a position.
    await assertProjectNotArchived(transaction, projectId)

    const [stats] = await transaction
      .select({
        active: sql<number>`count(*) filter (where ${customField.archivedAt} is null)`.mapWith(Number),
        last: sql<number>`coalesce(max(${customField.position}), 0)`.mapWith(Number)
      })
      .from(customField)
      .where(eq(customField.projectId, projectId))
    if (stats!.active >= CUSTOM_FIELD_MAX_FIELDS) {
      throw new CustomFieldInputError(`A project can have at most ${CUSTOM_FIELD_MAX_FIELDS} custom fields`)
    }

    const [created] = await rethrowConflict(transaction.insert(customField)
      .values({ projectId, name: parsed.name, type: parsed.type, currency, position: stats!.last + 1 })
      .returning({ id: customField.id }))
    const options: Option[] = parsed.type === 'single_select'
      ? await transaction.insert(customFieldOption)
          .values(parsed.options.map((option, index) => ({ fieldId: created!.id, name: option.name, position: index + 1 })))
          .returning({ id: customFieldOption.id, name: customFieldOption.name })
      : []

    const payload = { name: parsed.name, type: parsed.type, currency, options }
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

    return { id: created!.id, ...payload, archived: false }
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
 * Renames a field, changes a currency field's currency or replaces a single select's options, writing
 * custom_field.updated in the same transaction. Only what changes is written; an unchanged request writes no event.
 * Undefined when the project is not the owner's or has no such field. Throws CustomFieldNameConflictError on a taken
 * name and CustomFieldInputError for a currency or options the field's type does not have, or an unknown option id.
 */
export async function updateCustomField(database: Pick<Database, 'transaction'>, actorId: string, projectId: string, fieldId: string, input: CustomFieldUpdateInput): Promise<CustomFieldResponse | undefined> {
  const { name, currency, options } = customFieldUpdateInputSchema.parse(input)

  return database.transaction(async (transaction) => {
    if (!await ownsProject(transaction, projectId, actorId)) return undefined
    await assertProjectNotArchived(transaction, projectId)

    const [existing] = await transaction.select().from(customField)
      .where(and(eq(customField.projectId, projectId), eq(customField.id, fieldId)))
      .for('update')
    if (!existing) return undefined
    if (currency !== undefined && existing.type !== 'currency') throw new CustomFieldInputError('Only currency fields have a currency')
    if (options !== undefined && existing.type !== 'single_select') throw new CustomFieldInputError('Only single-select fields have options')

    const changes: { name?: string, currency?: string, options?: Option[] } = {}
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

    if (Object.keys(changes).length > 0) {
      await transaction.insert(domainEvent).values(customFieldUpdatedEventSchema.parse({
        id: randomUUID(),
        type: 'custom_field.updated',
        version: 1,
        actorId,
        projectId,
        aggregateType: 'custom_field',
        aggregateId: fieldId,
        payload: { name: changes.name ?? existing.name, changes, previous },
        occurredAt: new Date()
      }))
    }

    const [updated] = await selectFields(transaction, projectId, eq(customField.id, fieldId))
    return updated
  })
}
