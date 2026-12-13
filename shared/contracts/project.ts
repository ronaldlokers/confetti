import { z } from 'zod'

import { PROJECT_PREFIX_REGEX } from '../constants/project'

const projectNameSchema = z.string().trim().min(1).max(100)
const projectPrefixSchema = z.string().regex(PROJECT_PREFIX_REGEX)

export const createProjectSchema = z.strictObject({
  name: projectNameSchema,
  prefix: z.string().trim().toUpperCase().pipe(projectPrefixSchema)
})

export const projectResponseSchema = z.object({
  id: z.uuid(),
  name: projectNameSchema,
  prefix: projectPrefixSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
})

const count = z.number().int().nonnegative()

export const projectDetailResponseSchema = projectResponseSchema.extend({
  // The key of the backlog section that feeds the board.
  boardSectionKey: z.string().min(1).max(36),
  openIssues: count,
  inProgressIssues: count,
  doneIssues: count
})

export const projectSummaryResponseSchema = projectDetailResponseSchema.extend({
  epics: count,
  lastActivityAt: z.iso.datetime(),
  inProgressCard: z.object({ key: z.string(), title: z.string() }).nullable()
})

/** Body of PATCH /projects/:id/board. */
export const boardSectionInputSchema = z.object({ sectionKey: z.string().min(1).max(36) })

export const projectListResponseSchema = z.array(projectSummaryResponseSchema)

export type BoardSectionInput = z.output<typeof boardSectionInputSchema>
export type CreateProjectInput = z.output<typeof createProjectSchema>
export type ProjectResponse = z.output<typeof projectResponseSchema>
export type ProjectDetailResponse = z.output<typeof projectDetailResponseSchema>
export type ProjectSummaryResponse = z.output<typeof projectSummaryResponseSchema>
