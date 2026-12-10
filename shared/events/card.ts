import { z } from 'zod'

import { cardResponseSchema } from '../contracts/card'

export const cardCreatedEventSchema = z.strictObject({
  id: z.uuid(),
  type: z.literal('card.created'),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('card'),
  aggregateId: z.uuid(),
  payload: z.strictObject({
    key: cardResponseSchema.shape.key,
    type: z.literal('epic').optional(),
    parentCardId: z.uuid().optional(),
    title: cardResponseSchema.shape.title,
    description: cardResponseSchema.shape.description,
    backlogSection: cardResponseSchema.shape.backlogSection,
    status: cardResponseSchema.shape.status,
    rank: cardResponseSchema.shape.rank
  }),
  occurredAt: z.date()
})

export const cardMovedEventSchema = z.strictObject({
  id: z.uuid(),
  type: z.literal('card.moved'),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('card'),
  aggregateId: z.uuid(),
  payload: z.strictObject({
    key: cardResponseSchema.shape.key,
    previousBacklogSection: cardResponseSchema.shape.backlogSection,
    backlogSection: cardResponseSchema.shape.backlogSection,
    previousRank: cardResponseSchema.shape.rank,
    rank: cardResponseSchema.shape.rank,
    parentCardId: z.uuid().optional(),
    title: cardResponseSchema.shape.title.optional(),
    previousPosition: z.int().positive().optional(),
    position: z.int().positive().optional()
  }),
  occurredAt: z.date()
})

const cardUpdatedChangesSchema = z.strictObject({
  title: cardResponseSchema.shape.title.optional(),
  description: cardResponseSchema.shape.description.optional(),
  status: cardResponseSchema.shape.status.optional(),
  epicKey: cardResponseSchema.shape.key.nullable().optional()
})

export const cardUpdatedEventSchema = z.strictObject({
  id: z.uuid(),
  type: z.literal('card.updated'),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('card'),
  aggregateId: z.uuid(),
  payload: z.strictObject({
    key: cardResponseSchema.shape.key,
    changes: cardUpdatedChangesSchema,
    previous: cardUpdatedChangesSchema.optional(),
    parentCardId: z.uuid().optional(),
    title: cardResponseSchema.shape.title.optional()
  }),
  occurredAt: z.date()
})

export const cardDeletedEventSchema = cardUpdatedEventSchema.extend({
  type: z.literal('card.deleted'),
  payload: z.strictObject({
    key: cardResponseSchema.shape.key,
    title: cardResponseSchema.shape.title,
    parentCardId: z.uuid()
  })
})

export type CardCreatedEvent = z.output<typeof cardCreatedEventSchema>
export type CardMovedEvent = z.output<typeof cardMovedEventSchema>
export type CardUpdatedEvent = z.output<typeof cardUpdatedEventSchema>
