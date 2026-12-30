import { z } from 'zod'

import {
  CUSTOM_FIELD_MAX_FIELDS,
  CUSTOM_FIELD_MAX_OPTIONS,
  CUSTOM_FIELD_NAME_MAX_LENGTH,
  CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH,
  CUSTOM_FIELD_RANGE_TYPES,
  CUSTOM_FIELD_TYPES
} from '../constants/project'

// Trimmed first, so a name of only spaces is blank and fails min(1).
export const customFieldNameSchema = z.string().trim().min(1).max(CUSTOM_FIELD_NAME_MAX_LENGTH)
export const customFieldOptionNameSchema = z.string().trim().min(1).max(CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH)
// Only codes the runtime knows as ISO 4217 currencies, so EUR passes and XYZ does not.
const currencyCodes = new Set(Intl.supportedValuesOf('currency'))
export const currencyCodeSchema = z.string().refine(code => currencyCodes.has(code), { message: 'Unknown currency code' }).describe('An ISO 4217 code, such as EUR.')

export const customFieldOptionSchema = z.object({ id: z.uuid(), name: customFieldOptionNameSchema })

export const customFieldResponseSchema = z.object({
  id: z.uuid(),
  name: customFieldNameSchema,
  type: z.enum(CUSTOM_FIELD_TYPES),
  // Set for currency fields and currency ranges only.
  currency: currencyCodeSchema.nullable(),
  // What both ends of a range field are; null for other types.
  rangeOf: z.enum(CUSTOM_FIELD_RANGE_TYPES).nullable(),
  archived: z.boolean(),
  // Shown on board cards; never set on an archived field.
  showOnCard: z.boolean(),
  // In display order; empty unless the field is a single select.
  options: z.array(customFieldOptionSchema)
})

export const customFieldListResponseSchema = z.object({ items: z.array(customFieldResponseSchema) })

/** Query of GET /custom-fields: archived fields are left out unless `archived=true`, and then come after active ones. */
export const customFieldListQuerySchema = z.object({ archived: z.enum(['true', 'false']).optional().describe('`true` adds the archived fields, after the active ones.') })

/** Body of PUT /custom-fields/order: every active field of the project, once, in the new order. */
export const customFieldOrderInputSchema = z.strictObject({ ids: z.array(z.uuid()).min(1) })

/**
 * A single select's options in display order. An option with an id renames that option; one without is added.
 * Names are unique ignoring case.
 */
export const customFieldOptionsInputSchema = z
  .array(z.strictObject({ id: z.uuid().optional(), name: customFieldOptionNameSchema }))
  .min(1)
  .max(CUSTOM_FIELD_MAX_OPTIONS)
  .refine(options => new Set(options.map(option => option.name.toLowerCase())).size === options.length, { message: 'Option names must be unique' })
  .refine((options) => {
    const ids = options.flatMap(option => option.id ?? [])
    return new Set(ids).size === ids.length
  }, { message: 'Option ids must be unique' })

const plainTypes = CUSTOM_FIELD_TYPES.filter(type => type !== 'currency' && type !== 'single_select' && type !== 'range') as Exclude<(typeof CUSTOM_FIELD_TYPES)[number], 'currency' | 'single_select' | 'range'>[]

/** Body of POST /custom-fields: currency fields and currency ranges need a currency, single selects their options, ranges their data type. */
export const customFieldCreateInputSchema = z.discriminatedUnion('type', [
  z.strictObject({ name: customFieldNameSchema, type: z.enum(plainTypes) }),
  z.strictObject({ name: customFieldNameSchema, type: z.literal('currency'), currency: currencyCodeSchema }),
  z.strictObject({ name: customFieldNameSchema, type: z.literal('single_select'), options: customFieldOptionsInputSchema }),
  z.strictObject({ name: customFieldNameSchema, type: z.literal('range'), rangeOf: z.enum(CUSTOM_FIELD_RANGE_TYPES), currency: currencyCodeSchema.optional() })
    .refine(input => (input.rangeOf === 'currency') === (input.currency !== undefined), { message: 'A currency range, and only that, takes a currency', path: ['currency'] })
])

/**
 * Body of PATCH /custom-fields/:fieldId. The type never changes. A currency only fits a currency field or range and options
 * only a single select; options replace the whole list, so a left-out option is deleted. `archived` archives or
 * restores the field; archived fields stay editable. `showOnCard` shows the field on board cards, for at most
 * CUSTOM_FIELD_MAX_ON_CARD active fields; archiving turns it off.
 */
export const customFieldUpdateInputSchema = z.strictObject({
  name: customFieldNameSchema.optional(),
  currency: currencyCodeSchema.optional(),
  options: customFieldOptionsInputSchema.optional(),
  archived: z.boolean().optional(),
  showOnCard: z.boolean().optional()
}).refine(input => Object.keys(input).length > 0, { message: 'Nothing to change' })

export const CUSTOM_FIELD_TEXT_MAX_LENGTH = 500
export const CUSTOM_FIELD_URL_MAX_LENGTH = 2048

/** A currency amount as a decimal string, so it never meets float rounding; the currency caps its decimals. */
export const currencyAmountSchema = z.string().regex(/^-?\d{1,13}(\.\d+)?$/, { message: 'Expected an amount such as 4250.50' })

const rangeEndSchema = z.union([z.string(), z.number()]).nullable()
/** A range value: numbers for a number range, decimal strings for a currency range, ISO dates for a date range. */
export const rangeValueSchema = z.strictObject({ from: rangeEndSchema.default(null), to: rangeEndSchema.default(null) })
export type RangeValue = z.output<typeof rangeValueSchema>
export type CustomFieldValue = string | number | boolean | RangeValue

/** A value as an issue's custom field holds it, per field type: what PATCH takes and the card detail returns. */
export const customFieldValueSchemas = {
  // Blank text is no value: the service clears it.
  text: z.string().trim().max(CUSTOM_FIELD_TEXT_MAX_LENGTH),
  number: z.number().finite(),
  url: z.url({ protocol: /^https?$/, message: 'Expected an http or https URL' }).max(CUSTOM_FIELD_URL_MAX_LENGTH),
  currency: currencyAmountSchema,
  date: z.iso.date().refine(value => !value.startsWith('0000')),
  checkbox: z.boolean(),
  // The id of one of the field's options.
  single_select: z.uuid(),
  // Either end may be open; the service checks each end against the range's data type.
  range: rangeValueSchema
} satisfies Record<(typeof CUSTOM_FIELD_TYPES)[number], z.ZodType>

/** The customFields of PATCH /cards/:key, by field id: a value sets it, null clears it. */
export const customFieldValuesInputSchema = z
  .record(z.uuid(), z.union([z.string(), z.number(), z.boolean(), rangeValueSchema]).nullable())
  .refine(values => Object.keys(values).length <= CUSTOM_FIELD_MAX_FIELDS, { message: 'Too many custom fields' })

/** A value on the card detail, in project field order; archived fields keep their values but take no writes. */
export const cardCustomFieldValueResponseSchema = z.object({
  id: z.uuid(),
  name: customFieldNameSchema,
  type: z.enum(CUSTOM_FIELD_TYPES),
  currency: currencyCodeSchema.nullable(),
  rangeOf: z.enum(CUSTOM_FIELD_RANGE_TYPES).nullable(),
  archived: z.boolean(),
  value: z.union([z.string(), z.number(), z.boolean(), rangeValueSchema])
})

/**
 * A value on a board card, for a field shown on cards, in project field order. Ready to show: a single select holds
 * the option's name, not its id. Unchecked checkboxes are left out like empty values.
 */
export const boardCardFieldSchema = cardCustomFieldValueResponseSchema.omit({ archived: true })

export type BoardCardField = z.output<typeof boardCardFieldSchema>
export type CustomFieldResponse = z.output<typeof customFieldResponseSchema>
export type CustomFieldListResponse = z.output<typeof customFieldListResponseSchema>
export type CustomFieldCreateInput = z.output<typeof customFieldCreateInputSchema>
export type CustomFieldUpdateInput = z.output<typeof customFieldUpdateInputSchema>
