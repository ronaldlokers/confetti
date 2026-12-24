import { z } from 'zod'

import { cardResponseSchema } from './card'
import { assigneeAddedEventSchema, assigneeRemovedEventSchema, cardTimelineEventSchema } from './card-timeline'
import { sprintStartedEventSchema } from '../events/section'
import { PROJECT_MODES, SECTION_TYPES } from '../constants/project'
import { createProjectSchema, projectResponseSchema } from './project'
import { sectionNameSchema, sectionResponseSchema } from './section'

export const PROJECT_TIMELINE_DEFAULT_LIMIT = 20
export const PROJECT_TIMELINE_MAX_LIMIT = 100

export const projectTimelineQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(PROJECT_TIMELINE_MAX_LIMIT).default(PROJECT_TIMELINE_DEFAULT_LIMIT),
  before: z.string().min(1).max(200).optional().describe('The `nextCursor` of the page before.')
})

const projectCreatedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('project.created'),
  payload: createProjectSchema
})

const sectionKey = sectionResponseSchema.shape.key

const boardSectionChangedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('project.board_section_changed'),
  payload: z.object({
    previousKey: sectionKey,
    previousName: sectionResponseSchema.shape.name,
    key: sectionKey,
    name: sectionResponseSchema.shape.name
  })
})

const projectRenamedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('project.renamed'),
  payload: z.object({ name: projectResponseSchema.shape.name, previousName: projectResponseSchema.shape.name })
})

const modeChangedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('project.mode_changed'),
  payload: z.object({ previousMode: z.enum(PROJECT_MODES), mode: z.enum(PROJECT_MODES) })
})

const sectionTypeChangedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('section.type_changed'),
  payload: z.object({ key: sectionKey, name: sectionResponseSchema.shape.name, previousType: z.enum(SECTION_TYPES), type: z.enum(SECTION_TYPES) })
})

const sectionCreatedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('section.created'),
  payload: z.object({ key: sectionKey, name: sectionNameSchema, type: z.enum(SECTION_TYPES).optional() })
})

const sectionRenamedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('section.renamed'),
  payload: z.object({ key: sectionKey, name: sectionNameSchema, previousName: sectionResponseSchema.shape.name })
})

const sectionMovedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('section.moved'),
  payload: z.object({ key: sectionKey, name: sectionResponseSchema.shape.name, previousPosition: z.int().nonnegative(), position: z.int().nonnegative() })
})

const sectionDeletedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('section.deleted'),
  payload: z.object({
    key: sectionKey,
    name: sectionResponseSchema.shape.name,
    destinationKey: sectionKey.optional(),
    destinationName: sectionResponseSchema.shape.name.optional(),
    movedCards: z.int().nonnegative()
  })
})

const entryFields = {
  aggregate: z.object({ type: z.string(), id: z.string() }),
  // Current state of the card the event belongs to; null when it no longer exists or the event is not about a card.
  card: cardResponseSchema.pick({ key: true, title: true, type: true }).nullable()
}

const [created, moved, updated, deleted, subtask] = cardTimelineEventSchema.options

export const projectTimelineEventSchema = z.discriminatedUnion('type', [
  created.extend(entryFields),
  moved.extend(entryFields),
  updated.extend(entryFields),
  deleted.extend(entryFields),
  subtask.extend(entryFields),
  assigneeAddedEventSchema.extend(entryFields),
  assigneeRemovedEventSchema.extend(entryFields),
  projectCreatedEventSchema.extend(entryFields),
  boardSectionChangedEventSchema.extend(entryFields),
  projectRenamedEventSchema.extend(entryFields),
  modeChangedEventSchema.extend(entryFields),
  cardTimelineEventSchema.options[0].extend({ type: sprintStartedEventSchema.shape.type, payload: sprintStartedEventSchema.shape.payload, ...entryFields }),
  sectionTypeChangedEventSchema.extend(entryFields),
  sectionCreatedEventSchema.extend(entryFields),
  sectionRenamedEventSchema.extend(entryFields),
  sectionMovedEventSchema.extend(entryFields),
  sectionDeletedEventSchema.extend({ ...entryFields, type: z.literal('section.sprint_completed') }),
  sectionDeletedEventSchema.extend(entryFields)
])

export const projectTimelineResponseSchema = z.object({
  events: z.array(projectTimelineEventSchema),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable()
})

export type ProjectTimelineQuery = z.output<typeof projectTimelineQuerySchema>
export type ProjectTimelineEvent = z.output<typeof projectTimelineEventSchema>
export type ProjectTimelineResponse = z.output<typeof projectTimelineResponseSchema>
