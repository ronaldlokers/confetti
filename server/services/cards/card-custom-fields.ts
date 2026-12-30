import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { cardCustomFieldValue } from '#server/database/schema/card-custom-field-value'
import { customField, customFieldOption } from '#server/database/schema/custom-field'
import { domainEvent } from '#server/database/schema/domain-event'
import type { CustomFieldRangeType, CustomFieldType } from '#shared/constants/project'
import { type BoardCardField, customFieldValueSchemas, type RangeValue } from '#shared/contracts/custom-field'
import { cardCustomFieldChangedEventSchema } from '#shared/events/card'
import { fromRangeLiteral, toRangeLiteral } from './range-literal'

type Value = string | number | boolean | RangeValue
type Writer = Pick<Database, 'select' | 'insert' | 'delete'>

/** A custom field value the issue cannot take: an unknown or archived field, or a value that does not fit it. */
export class CustomFieldValueError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CustomFieldValueError'
  }
}

type FieldKind = { type: CustomFieldType, rangeOf: CustomFieldRangeType | null }

const scalarColumns = {
  text: 'textValue',
  url: 'textValue',
  number: 'numberValue',
  currency: 'numberValue',
  date: 'dateValue',
  checkbox: 'booleanValue',
  single_select: 'optionId'
} as const satisfies Record<Exclude<CustomFieldType, 'range'>, string>

const valueColumn = ({ type, rangeOf }: FieldKind) =>
  type === 'range' ? rangeOf === 'date' ? 'dateRangeValue' : 'numberRangeValue' : scalarColumns[type]

/** A stored column value as the API gives it: numeric comes back as a string, a range as its literal. */
function toValue({ type, rangeOf }: FieldKind, stored: unknown): Value {
  if (type === 'range') return fromRangeLiteral(stored as string, rangeOf!)
  // A number field returns a number, a currency amount keeps its decimals.
  return type === 'number' ? Number(stored) : stored as Value
}

const sameValue = (a: Value | null, b: Value | null) =>
  a === b || (typeof a === 'object' && typeof b === 'object' && !!a && !!b && a.from === b.from && a.to === b.to)

const emptyRow = { textValue: null, numberValue: null, dateValue: null, booleanValue: null, optionId: null, numberRangeValue: null, dateRangeValue: null }

/** The issue's values with their fields, active fields first, each in project field order. */
export async function listCardCustomFields(database: Pick<Database, 'select'>, cardId: string, projectId: string) {
  const rows = await database
    .select({
      id: customField.id,
      name: customField.name,
      type: customField.type,
      currency: customField.currency,
      rangeOf: customField.rangeOf,
      archived: sql<boolean>`${customField.archivedAt} is not null`,
      textValue: cardCustomFieldValue.textValue,
      numberValue: cardCustomFieldValue.numberValue,
      dateValue: cardCustomFieldValue.dateValue,
      booleanValue: cardCustomFieldValue.booleanValue,
      optionId: cardCustomFieldValue.optionId,
      numberRangeValue: cardCustomFieldValue.numberRangeValue,
      dateRangeValue: cardCustomFieldValue.dateRangeValue
    })
    .from(cardCustomFieldValue)
    .innerJoin(customField, eq(cardCustomFieldValue.fieldId, customField.id))
    .where(and(eq(cardCustomFieldValue.cardId, cardId), eq(cardCustomFieldValue.projectId, projectId)))
    .orderBy(asc(sql`${customField.archivedAt} is not null`), asc(customField.position), asc(customField.id))

  return rows.map(({ textValue, numberValue, dateValue, booleanValue, optionId, numberRangeValue, dateRangeValue, ...field }) => {
    const stored = { textValue, numberValue, dateValue, booleanValue, optionId, numberRangeValue, dateRangeValue }[valueColumn(field)]
    return { ...field, value: toValue(field, stored) }
  })
}

/**
 * The values board cards show, by card id: active fields shown on cards, in project field order. A single select
 * gives its option's name; unchecked checkboxes are left out. `all` includes the fields not shown on cards.
 */
export async function listBoardCardFields(database: Pick<Database, 'select'>, projectId: string, cardIds: string[], all = false) {
  const byCard = new Map<string, BoardCardField[]>()
  if (cardIds.length === 0) return byCard

  const rows = await database
    .select({
      cardId: cardCustomFieldValue.cardId,
      id: customField.id,
      name: customField.name,
      type: customField.type,
      currency: customField.currency,
      rangeOf: customField.rangeOf,
      textValue: cardCustomFieldValue.textValue,
      numberValue: cardCustomFieldValue.numberValue,
      dateValue: cardCustomFieldValue.dateValue,
      booleanValue: cardCustomFieldValue.booleanValue,
      optionName: customFieldOption.name,
      numberRangeValue: cardCustomFieldValue.numberRangeValue,
      dateRangeValue: cardCustomFieldValue.dateRangeValue
    })
    .from(cardCustomFieldValue)
    .innerJoin(customField, eq(cardCustomFieldValue.fieldId, customField.id))
    .leftJoin(customFieldOption, eq(cardCustomFieldValue.optionId, customFieldOption.id))
    .where(and(
      eq(cardCustomFieldValue.projectId, projectId),
      inArray(cardCustomFieldValue.cardId, cardIds),
      isNull(customField.archivedAt),
      all ? undefined : eq(customField.showOnCard, true),
      sql`${cardCustomFieldValue.booleanValue} is not false`
    ))
    .orderBy(asc(customField.position), asc(customField.id))

  for (const { cardId, textValue, numberValue, dateValue, booleanValue, optionName, numberRangeValue, dateRangeValue, ...field } of rows) {
    const stored = { textValue, numberValue, dateValue, booleanValue, optionId: optionName, numberRangeValue, dateRangeValue }[valueColumn(field)]
    const value = toValue(field, stored)
    byCard.set(cardId, [...byCard.get(cardId) ?? [], { ...field, value }])
  }
  return byCard
}

/** The amount with the currency's decimals (EUR 4250.5 becomes 4250.50), or an error when it has more. */
function normalizeAmount(amount: string, currency: string, fieldName: string) {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  const [, sign, whole, fraction = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount)!
  if (fraction.length > digits) {
    throw new CustomFieldValueError(`${fieldName}: ${currency} amounts take at most ${digits} decimals`)
  }
  const integer = BigInt(whole!).toString()
  const decimals = digits ? `.${fraction.padEnd(digits, '0')}` : ''
  const zero = integer === '0' && !/[1-9]/.test(fraction)
  return `${zero ? '' : sign}${integer}${decimals}`
}

/** A range's ends checked against its data type, or null when both are open. */
function parseRange({ name, rangeOf, currency }: { name: string, rangeOf: CustomFieldRangeType, currency: string | null }, range: RangeValue): RangeValue | null {
  const end = (raw: string | number | null) => {
    if (raw === null) return null
    const parsed = customFieldValueSchemas[rangeOf].safeParse(raw)
    if (!parsed.success) throw new CustomFieldValueError(`${name}: ${parsed.error.issues[0]?.message ?? 'Invalid value'}`)
    return rangeOf === 'currency' ? normalizeAmount(parsed.data as string, currency!, name) : parsed.data
  }
  const from = end(range.from)
  const to = end(range.to)
  if (from === null && to === null) return null
  // ISO dates order as text; numbers and amounts as numbers.
  if (from !== null && to !== null && (rangeOf === 'date' ? from > to : Number(from) > Number(to))) {
    throw new CustomFieldValueError(`${name}: From cannot be greater than to`)
  }
  return { from, to }
}

async function parseValue(database: Writer, field: { id: string, name: string, currency: string | null } & FieldKind, raw: Value) {
  const parsed = customFieldValueSchemas[field.type].safeParse(raw)
  if (!parsed.success) throw new CustomFieldValueError(`${field.name}: ${parsed.error.issues[0]?.message ?? 'Invalid value'}`)
  const value = parsed.data as Value

  if (field.type === 'range') return parseRange({ ...field, rangeOf: field.rangeOf! }, value as RangeValue)
  if (field.type === 'text' && value === '') return null
  if (field.type === 'currency') return normalizeAmount(value as string, field.currency!, field.name)
  if (field.type === 'single_select') {
    const [option] = await database.select({ id: customFieldOption.id }).from(customFieldOption)
      .where(and(eq(customFieldOption.fieldId, field.id), eq(customFieldOption.id, value as string))).limit(1)
    if (!option) throw new CustomFieldValueError(`${field.name}: Option not found`)
  }
  return value
}

/**
 * Sets (a value) or clears (null) the issue's values by field id, inside the caller's transaction, writing one
 * card.custom_field.changed event per value that changed. Only active fields of the issue's own project take writes.
 * Returns whether anything changed.
 */
export async function setCardCustomFields(
  database: Writer,
  actorId: string,
  target: { id: string, projectId: string, key: string },
  input: Record<string, Value | null>,
  occurredAt: Date
) {
  const ids = Object.keys(input)
  if (ids.length === 0) return false

  const fields = await database
    .select({ id: customField.id, name: customField.name, type: customField.type, currency: customField.currency, rangeOf: customField.rangeOf, archivedAt: customField.archivedAt })
    .from(customField)
    .where(and(eq(customField.projectId, target.projectId), inArray(customField.id, ids)))
  const current = new Map((await listCardCustomFields(database, target.id, target.projectId)).map(value => [value.id, value.value]))
  const events = []

  for (const [fieldId, raw] of Object.entries(input)) {
    const field = fields.find(candidate => candidate.id === fieldId)
    if (!field) throw new CustomFieldValueError(`Custom field ${fieldId} not found`)
    if (field.archivedAt) throw new CustomFieldValueError(`${field.name}: Archived fields cannot be changed`)

    const value = raw === null ? null : await parseValue(database, field, raw)
    const previous = current.get(fieldId) ?? null
    if (sameValue(value, previous)) continue

    const where = and(eq(cardCustomFieldValue.cardId, target.id), eq(cardCustomFieldValue.fieldId, fieldId))
    if (value === null) {
      await database.delete(cardCustomFieldValue).where(where)
    } else {
      const stored = typeof value === 'object' ? toRangeLiteral(value) : typeof value === 'number' ? String(value) : value
      const row = { ...emptyRow, [valueColumn(field)]: stored }
      await database.insert(cardCustomFieldValue)
        .values({ projectId: target.projectId, cardId: target.id, fieldId, ...row })
        .onConflictDoUpdate({ target: [cardCustomFieldValue.cardId, cardCustomFieldValue.fieldId], set: row })
    }

    events.push(cardCustomFieldChangedEventSchema.parse({
      id: randomUUID(),
      type: 'card.custom_field.changed',
      version: 1,
      actorId,
      projectId: target.projectId,
      aggregateType: 'card',
      aggregateId: target.id,
      payload: { key: target.key, fieldId, previous, value },
      occurredAt
    }))
  }

  if (events.length) await database.insert(domainEvent).values(events)
  return events.length > 0
}
