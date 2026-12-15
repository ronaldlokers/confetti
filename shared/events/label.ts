import { z } from 'zod'

import { labelColorSchema, labelNameSchema } from '../contracts/label'

const eventFields = {
  id: z.uuid(),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('label'),
  aggregateId: z.uuid(),
  occurredAt: z.date()
}

export const labelCreatedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('label.created'),
  payload: z.strictObject({ name: labelNameSchema, color: labelColorSchema })
})

const labelChangesSchema = z.strictObject({ name: labelNameSchema.optional(), color: labelColorSchema.optional() })

// Only the fields that changed, with their values before.
export const labelUpdatedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('label.updated'),
  payload: z.strictObject({ name: labelNameSchema, changes: labelChangesSchema, previous: labelChangesSchema })
})

export const labelArchivedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('label.archived'),
  payload: z.strictObject({ name: labelNameSchema })
})

export const labelRestoredEventSchema = labelArchivedEventSchema.extend({ type: z.literal('label.restored') })
