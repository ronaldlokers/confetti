import { z } from 'zod'

import { cardResponseSchema } from './card'

export const PROJECT_OVERVIEW_WEEKS = 8
export const PROJECT_OVERVIEW_RECENT = 5

export const projectOverviewQuerySchema = z.object({
  // Validated and defaulted to UTC by resolveTimeZone, so any string is accepted here.
  tz: z.string().max(100).optional().describe('IANA time zone the weeks are counted in; UTC when left out or unknown.')
})

export const projectOverviewResponseSchema = z.object({
  // Oldest first, the last entry is the current week. `weekStart` is the Monday (YYYY-MM-DD) in the requested zone.
  throughput: z.array(z.object({ weekStart: z.string().regex(/^\d{4}-\d\d-\d\d$/), done: z.int().nonnegative() })).length(PROJECT_OVERVIEW_WEEKS),
  recentlyDone: z.array(z.object({
    key: cardResponseSchema.shape.key,
    title: cardResponseSchema.shape.title,
    epic: cardResponseSchema.pick({ key: true, title: true }).nullable(),
    doneAt: z.iso.datetime()
  })).max(PROJECT_OVERVIEW_RECENT),
  // Card key to the time of its latest move to in progress, for the cards that are in progress now.
  inProgressSince: z.record(z.string(), z.iso.datetime())
})

export type ProjectOverviewResponse = z.output<typeof projectOverviewResponseSchema>
