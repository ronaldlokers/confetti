import { z } from 'zod'

import { CUSTOM_FIELD_RANGE_TYPES, CUSTOM_FIELD_TYPES } from '../constants/project'
import { currencyCodeSchema, customFieldNameSchema, customFieldOptionSchema } from '../contracts/custom-field'

const eventFields = {
  id: z.uuid(),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('custom_field'),
  aggregateId: z.uuid(),
  occurredAt: z.date()
}

export const customFieldCreatedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('custom_field.created'),
  payload: z.strictObject({
    name: customFieldNameSchema,
    type: z.enum(CUSTOM_FIELD_TYPES),
    currency: currencyCodeSchema.nullable(),
    // Missing on events from before ranges.
    rangeOf: z.enum(CUSTOM_FIELD_RANGE_TYPES).nullable().optional(),
    options: z.array(customFieldOptionSchema)
  })
})

const customFieldChangesSchema = z.strictObject({
  name: customFieldNameSchema.optional(),
  currency: currencyCodeSchema.optional(),
  options: z.array(customFieldOptionSchema).optional(),
  showOnCard: z.boolean().optional()
})

// Only what changed, with the values before; options are the whole list in order.
export const customFieldUpdatedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('custom_field.updated'),
  payload: z.strictObject({ name: customFieldNameSchema, changes: customFieldChangesSchema, previous: customFieldChangesSchema })
})

export const customFieldArchivedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('custom_field.archived'),
  payload: z.strictObject({ name: customFieldNameSchema })
})

export const customFieldRestoredEventSchema = customFieldArchivedEventSchema.extend({ type: z.literal('custom_field.restored') })
