import { z } from 'zod'

import { cardResponseSchema } from './card'
import { cardTimelineEventSchema } from './card-timeline'
import { createProjectSchema } from './project'

export const PROJECT_TIMELINE_DEFAULT_LIMIT = 20
export const PROJECT_TIMELINE_MAX_LIMIT = 100

export const projectTimelineQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(PROJECT_TIMELINE_MAX_LIMIT).default(PROJECT_TIMELINE_DEFAULT_LIMIT),
  before: z.string().min(1).max(200).optional()
})

const projectCreatedEventSchema = cardTimelineEventSchema.options[0].extend({
  type: z.literal('project.created'),
  payload: createProjectSchema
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
  projectCreatedEventSchema.extend(entryFields)
])

export const projectTimelineResponseSchema = z.object({
  events: z.array(projectTimelineEventSchema),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable()
})

export type ProjectTimelineQuery = z.output<typeof projectTimelineQuerySchema>
export type ProjectTimelineEvent = z.output<typeof projectTimelineEventSchema>
export type ProjectTimelineResponse = z.output<typeof projectTimelineResponseSchema>
