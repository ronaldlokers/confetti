import { type AnyColumn, type SQL, and, asc, eq, inArray, isNull, not, or, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardCategory } from './card-status'
import { cardAssignee } from '#server/database/schema/card-assignee'
import { cardCustomFieldValue } from '#server/database/schema/card-custom-field-value'
import { customField } from '#server/database/schema/custom-field'
import { cardLabel, label } from '#server/database/schema/label'
import type { CardStatus } from '#shared/constants/card'
import type { CardLabelResponse, CustomFieldFilter } from '#shared/contracts/card'
import type { CustomFieldRangeType, CustomFieldType } from '#shared/constants/project'
import { customFieldValueSchemas } from '#shared/contracts/custom-field'
import { toRangeLiteral } from './range-literal'

// Each card's labels, active and archived, by name ignoring case (as in get-card): one correlated lookup in the
// same query, so no request per card.
export const cardLabels = () => sql<CardLabelResponse[]>`coalesce((
  select json_agg(json_build_object('id', ${label.id}, 'name', ${label.name}, 'color', ${label.color},
    'archived', ${label.archivedAt} is not null) order by lower(${label.name}), ${label.id})
  from ${cardLabel} inner join ${label} on ${label.id} = ${cardLabel.labelId}
  where ${cardLabel.cardId} = ${card.id} and ${cardLabel.projectId} = ${card.projectId}), '[]'::json)`

/** One card's labels, active and archived, by name ignoring case. */
export const listCardLabels = (database: Pick<Database, 'select'>, projectId: string, cardId: string) => database
  .select({ id: label.id, name: label.name, color: label.color, archived: sql<boolean>`${label.archivedAt} is not null` })
  .from(cardLabel)
  .innerJoin(label, eq(cardLabel.labelId, label.id))
  .where(and(eq(cardLabel.cardId, cardId), eq(cardLabel.projectId, projectId)))
  .orderBy(asc(sql`lower(${label.name})`), asc(label.id))

// Cards carrying any of the labels; no labels means no filter. Archived labels match like active ones.
export const hasAnyLabel = (labelIds: string[]) => labelIds.length
  ? sql`exists (select 1 from ${cardLabel} where ${cardLabel.cardId} = ${card.id}
      and ${cardLabel.projectId} = ${card.projectId} and ${inArray(cardLabel.labelId, labelIds)})`
  : undefined

// Cards assigned to any of the people (`me` is `actorId`), or with nobody assigned for `unassigned`; empty means no filter.
export function hasAnyAssignee(assignees: string[], actorId: string) {
  if (!assignees.length) return undefined
  const ids = assignees.filter(id => id !== 'unassigned').map(id => id === 'me' ? actorId : id)
  const assigned = (people: string[]) => sql`exists (select 1 from ${cardAssignee} where ${cardAssignee.cardId} = ${card.id}
    ${people.length ? sql`and ${inArray(cardAssignee.userId, people)}` : sql``})`
  const anyOf = ids.length ? assigned(ids) : undefined
  if (!assignees.includes('unassigned')) return anyOf
  return anyOf ? or(anyOf, not(assigned([]))) : not(assigned([]))
}

export type CardFilters = { label?: string[], epic?: string[], status?: CardStatus[], assignee?: string[], field?: CustomFieldFilter[] }

// The list filters: any of the labels, any of the epics (by key; a key of another project matches nothing), any of
// the statuses and any of the assignees; an empty or missing list is no filter. `epicNumber` is the joined epic's
// number, `actorId` who `me` stands for.
export function cardFilters(filters: CardFilters, prefix: string, epicNumber: AnyColumn, actorId: string) {
  const epicNumbers = (filters.epic ?? []).flatMap((key) => {
    const separator = key.lastIndexOf('-')
    return key.slice(0, separator) === prefix ? [Number(key.slice(separator + 1))] : []
  })
  return and(
    hasAnyLabel(filters.label ?? []),
    filters.epic?.length ? (epicNumbers.length ? inArray(epicNumber, epicNumbers) : sql`false`) : undefined,
    filters.status?.length ? inArray(cardCategory, filters.status) : undefined,
    hasAnyAssignee(filters.assignee ?? [], actorId)
  )
}

/** A custom field filter whose operator or value does not fit the field's type. */
export class CustomFieldFilterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CustomFieldFilterError'
  }
}

const rangeOperators = ['gte', 'lte']
const operators: Record<CustomFieldType, string[]> = {
  text: ['contains'],
  url: [],
  number: rangeOperators,
  currency: rangeOperators,
  date: rangeOperators,
  checkbox: ['is'],
  single_select: ['is'],
  range: rangeOperators
}

const hasValue = (fieldId: string, condition: SQL) => sql`exists (select 1 from ${cardCustomFieldValue}
  where ${cardCustomFieldValue.cardId} = ${card.id} and ${cardCustomFieldValue.projectId} = ${card.projectId}
  and ${cardCustomFieldValue.fieldId} = ${fieldId} and ${condition})`

function fieldCondition(field: { name: string, type: CustomFieldType, rangeOf: CustomFieldRangeType | null }, { fieldId, op, value }: CustomFieldFilter): SQL {
  const invalid = new CustomFieldFilterError(`${field.name}: Invalid ${op} filter`)
  if (!operators[field.type].includes(op)) throw invalid
  const compare = (column: AnyColumn, operand: SQL) => hasValue(fieldId, op === 'gte' ? sql`${column} >= ${operand}` : sql`${column} <= ${operand}`)

  // A range matches when it overlaps what the filter leaves: from the value up (gte) or up to it (lte).
  if (field.type === 'range') {
    const rangeOf = field.rangeOf!
    if (!(rangeOf === 'number' ? Number.isFinite(Number(value)) && value.trim() : customFieldValueSchemas[rangeOf].safeParse(value).success)) throw invalid
    const literal = toRangeLiteral({ from: null, to: null, [op === 'gte' ? 'from' : 'to']: rangeOf === 'number' ? Number(value) : value })
    return hasValue(fieldId, rangeOf === 'date'
      ? sql`${cardCustomFieldValue.dateRangeValue} && ${literal}::daterange`
      : sql`${cardCustomFieldValue.numberRangeValue} && ${literal}::numrange`)
  }
  if (field.type === 'text') return hasValue(fieldId, sql`strpos(lower(${cardCustomFieldValue.textValue}), lower(${value})) > 0`)
  if (field.type === 'number') {
    if (!value.trim() || !Number.isFinite(Number(value))) throw invalid
    return compare(cardCustomFieldValue.numberValue, sql`${String(Number(value))}::numeric`)
  }
  if (field.type === 'checkbox') {
    if (value !== 'true' && value !== 'false') throw invalid
    // Unchecked and never set look the same on the card, so `false` takes both.
    const checked = hasValue(fieldId, sql`${cardCustomFieldValue.booleanValue}`)
    return value === 'true' ? checked : not(checked)
  }
  if (!customFieldValueSchemas[field.type].safeParse(value).success) throw invalid
  if (field.type === 'currency') return compare(cardCustomFieldValue.numberValue, sql`${value}::numeric`)
  if (field.type === 'date') return compare(cardCustomFieldValue.dateValue, sql`${value}::date`)
  return hasValue(fieldId, sql`${cardCustomFieldValue.optionId} = ${value}`)
}

/**
 * The custom field filters of one project: every filter has to match, except that several `is` on one field match
 * any of them. Filters on a field that is not an active one of the project are ignored.
 */
export async function customFieldFilters(database: Pick<Database, 'select'>, projectId: string, filters: CustomFieldFilter[] = []) {
  if (!filters.length) return undefined
  const fields = await database.select({ id: customField.id, name: customField.name, type: customField.type, rangeOf: customField.rangeOf }).from(customField)
    .where(and(eq(customField.projectId, projectId), isNull(customField.archivedAt),
      inArray(customField.id, filters.map(filter => filter.fieldId))))

  return and(...fields.map((field) => {
    const own = filters.filter(filter => filter.fieldId === field.id)
    const conditions = own.map(filter => fieldCondition(field, filter))
    return own.every(filter => filter.op === 'is') ? or(...conditions) : and(...conditions)
  }))
}
