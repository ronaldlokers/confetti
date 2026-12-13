import { z } from 'zod'

import { SECTION_TYPES } from '../constants/project'
import { sectionNameSchema } from '../contracts/section'

const eventFields = {
  id: z.uuid(),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('section'),
  // The section key.
  aggregateId: z.string().min(1).max(36),
  occurredAt: z.date()
}

export const sectionCreatedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('section.created'),
  // `type` is only there for a sprint; a list is what a section was before sprints existed.
  payload: z.strictObject({ key: z.string().min(1).max(36), name: sectionNameSchema, type: z.enum(SECTION_TYPES).optional() })
})

export const sectionTypeChangedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('section.type_changed'),
  payload: z.strictObject({
    key: z.string().min(1).max(36),
    name: z.string().min(1).max(100),
    previousType: z.enum(SECTION_TYPES),
    type: z.enum(SECTION_TYPES)
  })
})

export const sectionRenamedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('section.renamed'),
  // previousName is not held to 50 characters: it may be a name from before this limit.
  payload: z.strictObject({ key: z.string().min(1).max(36), name: sectionNameSchema, previousName: z.string().min(1).max(100) })
})

export const sectionMovedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('section.moved'),
  payload: z.strictObject({
    key: z.string().min(1).max(36),
    name: z.string().min(1).max(100),
    previousPosition: z.int().nonnegative(),
    position: z.int().nonnegative()
  })
})

export const sectionDeletedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('section.deleted'),
  // The destination is left out when the section was empty and none was given.
  payload: z.strictObject({
    key: z.string().min(1).max(36),
    name: z.string().min(1).max(100),
    destinationKey: z.string().min(1).max(36).optional(),
    destinationName: z.string().min(1).max(100).optional(),
    movedCards: z.int().nonnegative()
  })
})

export const sprintStartedEventSchema = z.strictObject({
  ...eventFields,
  type: z.literal('section.sprint_started'),
  payload: z.strictObject({
    key: z.string().min(1).max(36),
    name: z.string().min(1).max(100),
    startDate: z.iso.date(),
    endDate: z.iso.date()
  })
})

export const sprintCompletedEventSchema = sectionDeletedEventSchema.extend({
  type: z.literal('section.sprint_completed')
})
