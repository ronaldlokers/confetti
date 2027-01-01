import { z } from 'zod'

import { CARD_TYPES } from '../constants/card'
import { cardTypeReferenceSchema } from './card'
import { parentRequiredSchema, parentTypeIdsSchema } from './card-type'
import { PROJECT_MEMBER_ROLES, PROJECT_MODES, PROJECT_PREFIX_REGEX } from '../constants/project'

const projectNameSchema = z.string().trim().min(1).max(100)
const projectPrefixSchema = z.string().regex(PROJECT_PREFIX_REGEX)

export const createProjectSchema = z.strictObject({
  name: projectNameSchema,
  prefix: z.string().trim().toUpperCase().pipe(projectPrefixSchema).describe('2 to 4 letters and digits, starting with a letter; made upper case.')
})

/** Body of PATCH /projects/:id. The prefix is not accepted: it is part of every card key. */
export const updateProjectSchema = z.strictObject({ name: projectNameSchema })

export const projectResponseSchema = z.object({
  id: z.uuid(),
  name: projectNameSchema,
  prefix: projectPrefixSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
})

const count = z.number().int().nonnegative()

const projectDetailBaseSchema = projectResponseSchema.extend({
  // The key of the backlog section that feeds the board.
  boardSectionKey: z.string().min(1).max(36),
  // Kanban (the default) or sprints.
  mode: z.enum(PROJECT_MODES),
  // When the project was archived; null while it is active.
  archivedAt: z.iso.datetime().nullable(),
  // The signed-in person's role in this project.
  role: z.enum(PROJECT_MEMBER_ROLES),
  openIssues: count,
  inProgressIssues: count,
  doneIssues: count
})

export const projectDetailResponseSchema = projectDetailBaseSchema.extend({
  // The project's card types, in the order menus show them.
  cardTypes: z.array(cardTypeReferenceSchema.extend({
    level: z.enum(CARD_TYPES).describe('`epic` (Collections), `issue` (Main) or `task` (Steps).'),
    pluralName: z.string(),
    description: z.string(),
    archived: z.boolean().describe('Archived types keep their cards but take no new ones.'),
    parentTypeIds: parentTypeIdsSchema,
    parentRequired: parentRequiredSchema
  }))
})

export const projectSummaryResponseSchema = projectDetailBaseSchema.extend({
  // The project's owner, shown as "shared by" on projects shared with the signed-in person.
  owner: z.object({ name: z.string() }),
  epics: count,
  lastActivityAt: z.iso.datetime(),
  inProgressCard: z.object({ key: z.string(), title: z.string() }).nullable()
})

/** Body of PATCH /projects/:id/board. */
export const boardSectionInputSchema = z.object({ sectionKey: z.string().min(1).max(36) })

/** Body of PATCH /projects/:id/mode. */
export const projectModeInputSchema = z.object({ mode: z.enum(PROJECT_MODES) })

export const projectListResponseSchema = z.array(projectSummaryResponseSchema)

/** Query of GET /projects. Anything but `true` lists the active projects. */
export const projectListQuerySchema = z.object({
  archived: z.enum(['true', 'false']).optional().catch(undefined).describe('`true` for the archived projects instead.')
})

/** Answer of GET /projects/:id/estimates, by section key; a section without issues is left out. */
export const projectEstimatesResponseSchema = z.record(z.string(), z.object({
  name: z.string().describe('The name of the section.'),
  points: z.number().nonnegative(),
  unestimated: count.describe('How many issues have no estimate.')
}))

export type ProjectModeInput = z.output<typeof projectModeInputSchema>
export type BoardSectionInput = z.output<typeof boardSectionInputSchema>
export type UpdateProjectInput = z.output<typeof updateProjectSchema>
export type CreateProjectInput = z.output<typeof createProjectSchema>
export type ProjectResponse = z.output<typeof projectResponseSchema>
export type ProjectDetailResponse = z.output<typeof projectDetailResponseSchema>
export type ProjectSummaryResponse = z.output<typeof projectSummaryResponseSchema>
