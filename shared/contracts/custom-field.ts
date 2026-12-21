import { z } from 'zod'

import {
  CUSTOM_FIELD_MAX_OPTIONS,
  CUSTOM_FIELD_NAME_MAX_LENGTH,
  CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH,
  CUSTOM_FIELD_TYPES
} from '../constants/project'

// Trimmed first, so a name of only spaces is blank and fails min(1).
export const customFieldNameSchema = z.string().trim().min(1).max(CUSTOM_FIELD_NAME_MAX_LENGTH)
export const customFieldOptionNameSchema = z.string().trim().min(1).max(CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH)
// Only codes the runtime knows as ISO 4217 currencies, so EUR passes and XYZ does not.
const currencyCodes = new Set(Intl.supportedValuesOf('currency'))
export const currencyCodeSchema = z.string().refine(code => currencyCodes.has(code), { message: 'Unknown currency code' })

export const customFieldOptionSchema = z.object({ id: z.uuid(), name: customFieldOptionNameSchema })

export const customFieldResponseSchema = z.object({
  id: z.uuid(),
  name: customFieldNameSchema,
  type: z.enum(CUSTOM_FIELD_TYPES),
  // Set for currency fields only.
  currency: currencyCodeSchema.nullable(),
  archived: z.boolean(),
  // In display order; empty unless the field is a single select.
  options: z.array(customFieldOptionSchema)
})

export const customFieldListResponseSchema = z.object({ items: z.array(customFieldResponseSchema) })

/** Query of GET /custom-fields: archived fields are left out unless `archived=true`, and then come after active ones. */
export const customFieldListQuerySchema = z.object({ archived: z.enum(['true', 'false']).optional() })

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

const plainTypes = CUSTOM_FIELD_TYPES.filter(type => type !== 'currency' && type !== 'single_select') as Exclude<(typeof CUSTOM_FIELD_TYPES)[number], 'currency' | 'single_select'>[]

/** Body of POST /custom-fields: currency fields need a currency, single selects their options. */
export const customFieldCreateInputSchema = z.discriminatedUnion('type', [
  z.strictObject({ name: customFieldNameSchema, type: z.enum(plainTypes) }),
  z.strictObject({ name: customFieldNameSchema, type: z.literal('currency'), currency: currencyCodeSchema }),
  z.strictObject({ name: customFieldNameSchema, type: z.literal('single_select'), options: customFieldOptionsInputSchema })
])

/**
 * Body of PATCH /custom-fields/:fieldId. The type never changes. A currency only fits a currency field and options
 * only a single select; options replace the whole list, so a left-out option is deleted. `archived` archives or
 * restores the field; archived fields stay editable.
 */
export const customFieldUpdateInputSchema = z.strictObject({
  name: customFieldNameSchema.optional(),
  currency: currencyCodeSchema.optional(),
  options: customFieldOptionsInputSchema.optional(),
  archived: z.boolean().optional()
}).refine(input => Object.keys(input).length > 0, { message: 'Nothing to change' })

export type CustomFieldResponse = z.output<typeof customFieldResponseSchema>
export type CustomFieldListResponse = z.output<typeof customFieldListResponseSchema>
export type CustomFieldCreateInput = z.output<typeof customFieldCreateInputSchema>
export type CustomFieldUpdateInput = z.output<typeof customFieldUpdateInputSchema>
