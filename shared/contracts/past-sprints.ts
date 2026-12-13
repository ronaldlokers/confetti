import { z } from 'zod'

import { PROJECT_MODES } from '../constants/project'
import { cardSummaryResponseSchema } from './card'
import { projectResponseSchema } from './project'
import { sectionResponseSchema } from './section'

const pastSprintSchema = sectionResponseSchema.pick({ key: true, name: true, startDate: true }).extend({
  completedAt: z.iso.datetime().nullable(),
  cards: z.array(cardSummaryResponseSchema.pick({ key: true, title: true, epic: true }).extend({
    doneAt: z.iso.datetime().nullable()
  }))
})

export const pastSprintsResponseSchema = z.object({
  project: projectResponseSchema.pick({ name: true, prefix: true }).extend({ mode: z.enum(PROJECT_MODES) }),
  items: z.array(pastSprintSchema)
})

export type PastSprint = z.output<typeof pastSprintSchema>
export type PastSprintsResponse = z.output<typeof pastSprintsResponseSchema>
