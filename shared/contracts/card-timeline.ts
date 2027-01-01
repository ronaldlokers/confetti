import { z } from 'zod'

import { rangeValueSchema } from './custom-field'

import { REMINDER_RECURRENCES } from '../constants/card'
import { CUSTOM_FIELD_RANGE_TYPES, CUSTOM_FIELD_TYPES } from '../constants/project'
import { cardResponseSchema, relationshipSchema } from './card'

const customFieldValueSchema = z.union([z.string(), z.number(), z.boolean(), rangeValueSchema]).nullable()

const eventFields = {
  id: z.uuid(),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  actor: z.object({ id: z.string().min(1), name: z.string(), agent: z.boolean().optional(), app: z.boolean().optional() })
}

const changesSchema = cardResponseSchema.pick({ estimate: true, dueDate: true, priority: true, issueKind: true, title: true, description: true, status: true, statusName: true })
  .extend({ epicKey: cardResponseSchema.shape.key.nullable(), cardTypeName: z.string(), parentKey: cardResponseSchema.shape.key.nullable() }).partial()

// The assignee as they are now: name and whether they are an AI agent.
const assigneePayloadSchema = cardResponseSchema.pick({ key: true }).extend({
  userId: z.string().min(1),
  assignee: z.object({ id: z.string().min(1), name: z.string(), agent: z.boolean() })
})

const subtaskChangesSchema = changesSchema.omit({ estimate: true, issueKind: true, epicKey: true })

export const assigneeAddedEventSchema = z.object({ ...eventFields, type: z.literal('card.assignee.added'), payload: assigneePayloadSchema })
export const assigneeRemovedEventSchema = z.object({ ...eventFields, type: z.literal('card.assignee.removed'), payload: assigneePayloadSchema })

const PULL_REQUEST_ACTIONS = ['linked', 'unlinked', 'opened', 'merged', 'closed'] as const
export type PullRequestAction = typeof PULL_REQUEST_ACTIONS[number]

export const cardTimelineEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...eventFields,
    type: z.literal('card.created'),
    payload: cardResponseSchema.pick({ key: true, estimate: true, dueDate: true, priority: true, title: true, description: true, backlogSection: true, status: true, rank: true })
      .extend({ type: z.literal('epic').optional(), statusName: cardResponseSchema.shape.statusName.optional(), statusSet: z.literal(true).optional() })
  }),
  z.object({
    ...eventFields,
    type: z.literal('card.moved'),
    payload: cardResponseSchema.pick({ key: true, backlogSection: true, rank: true }).extend({
      previousBacklogSection: cardResponseSchema.shape.backlogSection,
      previousRank: cardResponseSchema.shape.rank,
      previousPosition: z.int().positive().optional(),
      position: z.int().positive().optional()
    })
  }),
  z.object({
    ...eventFields,
    type: z.literal('card.updated'),
    payload: z.object({
      key: cardResponseSchema.shape.key,
      changes: changesSchema,
      previous: changesSchema.optional()
    })
  }),
  z.object({
    ...eventFields,
    // 1: a task, 2: an issue or epic; both carry the key and title it had.
    version: z.union([z.literal(1), z.literal(2)]),
    type: z.literal('card.deleted'),
    payload: cardResponseSchema.pick({ key: true, title: true })
  }),
  z.object({
    ...eventFields,
    type: z.literal('card.archived'),
    payload: cardResponseSchema.pick({ key: true }).extend({ taskKeys: z.array(cardResponseSchema.shape.key).optional() })
  }),
  z.object({
    ...eventFields,
    type: z.literal('card.restored'),
    payload: cardResponseSchema.pick({ key: true, backlogSection: true })
  }),
  z.object({
    ...eventFields,
    type: z.literal('card.subtask.changed'),
    payload: cardResponseSchema.pick({ key: true, title: true }).extend({
      taskKey: cardResponseSchema.shape.key,
      taskId: z.uuid(),
      action: z.enum(['created', 'updated', 'moved', 'deleted']),
      changes: subtaskChangesSchema.optional(),
      previous: subtaskChangesSchema.optional(),
      previousPosition: z.int().positive().optional(),
      position: z.int().positive().optional()
    })
  }),
  z.object({
    ...eventFields,
    type: z.literal('card.custom_field.changed'),
    // The field as it is now (name, type, archived), and the current names of the options the values point at.
    payload: cardResponseSchema.pick({ key: true }).extend({
      fieldId: z.uuid(),
      field: z.object({ name: z.string(), type: z.enum(CUSTOM_FIELD_TYPES), currency: z.string().nullable(), rangeOf: z.enum(CUSTOM_FIELD_RANGE_TYPES).nullable(), archived: z.boolean() }),
      previous: customFieldValueSchema,
      value: customFieldValueSchema,
      options: z.record(z.string(), z.string())
    })
  }),
  z.object({
    ...eventFields,
    type: z.literal('card.link.changed'),
    payload: cardResponseSchema.pick({ key: true, title: true }).extend({
      otherKey: cardResponseSchema.shape.key, relationship: relationshipSchema, removed: z.boolean()
    })
  }),
  assigneeAddedEventSchema,
  assigneeRemovedEventSchema,
  z.object({
    ...eventFields,
    type: z.literal('card.reminder.changed'),
    // The reminder as it was at that moment; `at` of a completion is the occurrence that was completed.
    payload: cardResponseSchema.pick({ key: true }).extend({
      action: z.enum(['added', 'edited', 'snoozed', 'completed', 'deleted']),
      reminderId: z.uuid(),
      // Null for a reminder that follows a date which was not there.
      at: z.iso.datetime().nullable(),
      note: z.string().nullable(),
      recurrence: z.enum(REMINDER_RECURRENCES).nullable()
    })
  }),
  z.object({
    ...eventFields,
    type: z.literal('card.attachment.changed'),
    payload: cardResponseSchema.pick({ key: true }).extend({ action: z.enum(['added', 'deleted']), name: z.string() })
  }),
  z.object({
    ...eventFields,
    type: z.literal('card.pull_request.changed'),
    // The repository, title and address as they were at that moment.
    payload: cardResponseSchema.pick({ key: true }).extend({
      action: z.enum(PULL_REQUEST_ACTIONS),
      repository: z.string(),
      number: z.int().positive(),
      title: z.string(),
      url: z.url({ protocol: /^https$/ })
    })
  })
])

export const cardTimelineResponseSchema = z.array(cardTimelineEventSchema)
export type CardTimelineResponse = z.output<typeof cardTimelineResponseSchema>
