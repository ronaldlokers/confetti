import { z } from 'zod'

import { rangeValueSchema } from '../contracts/custom-field'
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
    estimate: cardResponseSchema.shape.estimate,
    dueDate: cardResponseSchema.shape.dueDate,
    priority: cardResponseSchema.shape.priority,
    title: cardResponseSchema.shape.title,
    description: cardResponseSchema.shape.description,
    backlogSection: cardResponseSchema.shape.backlogSection,
    status: cardResponseSchema.shape.status,
    // Newer events carry the project's own status next to its category; older ones have the category only.
    statusId: cardResponseSchema.shape.statusId.optional(),
    statusName: cardResponseSchema.shape.statusName.optional(),
    // Set when the card was created in another status than the project's default one.
    statusSet: z.literal(true).optional(),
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
  estimate: cardResponseSchema.shape.estimate,
  dueDate: cardResponseSchema.shape.dueDate,
  priority: cardResponseSchema.shape.priority,
  issueKind: cardResponseSchema.shape.issueKind,
  title: cardResponseSchema.shape.title.optional(),
  description: cardResponseSchema.shape.description.optional(),
  status: cardResponseSchema.shape.status.optional(),
  statusId: cardResponseSchema.shape.statusId.optional(),
  statusName: cardResponseSchema.shape.statusName.optional(),
  epicKey: cardResponseSchema.shape.key.nullable().optional(),
  cardTypeName: z.string().optional(),
  // A step's parent, when a type change gives or takes one.
  parentKey: cardResponseSchema.shape.key.nullable().optional()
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

// Version 1: a deleted task (its parent is the aggregate's context).
export const cardDeletedTaskEventSchema = cardUpdatedEventSchema.extend({
  type: z.literal('card.deleted'),
  payload: z.strictObject({
    key: cardResponseSchema.shape.key,
    title: cardResponseSchema.shape.title,
    parentCardId: z.uuid()
  })
})

// Version 2: a deleted issue or epic, with the cards the deletion took along or released.
export const cardDeletedCardEventSchema = cardDeletedTaskEventSchema.extend({
  version: z.literal(2),
  payload: z.strictObject({
    key: cardResponseSchema.shape.key,
    title: cardResponseSchema.shape.title,
    type: z.enum(['issue', 'epic']),
    taskKeys: z.array(cardResponseSchema.shape.key).optional(),
    unlinkedIssueKeys: z.array(cardResponseSchema.shape.key).optional()
  })
})

export const cardDeletedEventSchema = z.union([cardDeletedTaskEventSchema, cardDeletedCardEventSchema])

export type CardCreatedEvent = z.output<typeof cardCreatedEventSchema>
export type CardMovedEvent = z.output<typeof cardMovedEventSchema>
export type CardUpdatedEvent = z.output<typeof cardUpdatedEventSchema>

// Identifiers only: the label's name and colour live on the label and may change later.
export const cardLabelAddedEventSchema = z.strictObject({
  id: z.uuid(),
  type: z.literal('card.label.added'),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('card'),
  aggregateId: z.uuid(),
  payload: z.strictObject({ key: cardResponseSchema.shape.key, labelId: z.uuid() }),
  occurredAt: z.date()
})

export const cardLabelRemovedEventSchema = cardLabelAddedEventSchema.extend({ type: z.literal('card.label.removed') })

// Identifiers only: the person's name lives on the user and may change later.
export const cardAssigneeAddedEventSchema = cardLabelAddedEventSchema.extend({
  type: z.literal('card.assignee.added'),
  payload: z.strictObject({ key: cardResponseSchema.shape.key, userId: z.string().min(1) })
})

export const cardAssigneeRemovedEventSchema = cardAssigneeAddedEventSchema.extend({ type: z.literal('card.assignee.removed') })

// An issue archived with its tasks (taskKeys), or restored; backlogSection is where the restore put it.
export const cardArchivedEventSchema = cardLabelAddedEventSchema.extend({
  type: z.literal('card.archived'),
  payload: z.strictObject({ key: cardResponseSchema.shape.key, taskKeys: z.array(cardResponseSchema.shape.key).optional() })
})

export const cardRestoredEventSchema = cardLabelAddedEventSchema.extend({
  type: z.literal('card.restored'),
  payload: z.strictObject({ key: cardResponseSchema.shape.key, backlogSection: cardResponseSchema.shape.backlogSection })
})

// One per changed field; null is no value. Identifiers only: the field's name and option names may change later.
const customFieldEventValueSchema = z.union([z.string(), z.number(), z.boolean(), rangeValueSchema]).nullable()
export const cardCustomFieldChangedEventSchema = cardLabelAddedEventSchema.extend({
  type: z.literal('card.custom_field.changed'),
  payload: z.strictObject({
    key: cardResponseSchema.shape.key,
    fieldId: z.uuid(),
    previous: customFieldEventValueSchema,
    value: customFieldEventValueSchema
  })
})
