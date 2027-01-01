import { z } from 'zod'

import { cardTypeColorSchema, cardTypeIconSchema, cardTypeLevelSchema, cardTypeNameSchema } from '../contracts/card-type'

const eventFields = {
  id: z.uuid(),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('card_type'),
  aggregateId: z.uuid(),
  occurredAt: z.date()
}

const fields = z.strictObject({
  name: cardTypeNameSchema,
  pluralName: cardTypeNameSchema,
  icon: cardTypeIconSchema,
  color: cardTypeColorSchema,
  description: z.string()
})

const updatable = fields.extend({ parentTypeIds: z.array(z.uuid()).nullable(), parentRequired: z.boolean() })

export const cardTypeCreatedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('card_type.created'),
  payload: fields.extend({ level: cardTypeLevelSchema })
})

// Only the fields that changed, with their values before.
export const cardTypeUpdatedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('card_type.updated'),
  payload: z.strictObject({ name: cardTypeNameSchema, changes: updatable.partial(), previous: updatable.partial() })
})

export const cardTypeArchivedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('card_type.archived'),
  payload: z.strictObject({ name: cardTypeNameSchema })
})

export const cardTypeRestoredEventSchema = cardTypeArchivedEventSchema.extend({ type: z.literal('card_type.restored') })
export const cardTypeDeletedEventSchema = cardTypeArchivedEventSchema.extend({ type: z.literal('card_type.deleted') })

// One per reorder, on the project: the ids in their new order.
export const cardTypesReorderedEventSchema = z.strictObject({
  ...eventFields,
  aggregateType: z.literal('project'),
  type: z.literal('card_type.reordered'),
  payload: z.strictObject({ ids: z.array(z.uuid()) })
})
