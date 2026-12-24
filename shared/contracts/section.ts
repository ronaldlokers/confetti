import { z } from 'zod'

import { PROJECT_MODES, SECTION_TYPES, SPRINT_STATES } from '../constants/project'

export const sectionResponseSchema = z.object({
  // The value `card.backlogSection` holds: inbox, refined, ready, or a uuid for sections added later.
  key: z.string().min(1).max(36),
  name: z.string().min(1).max(100),
  position: z.int().nonnegative(),
  // A list, or a sprint (only in a project in sprint mode); a sprint has a state, a list has none.
  type: z.enum(SECTION_TYPES),
  startDate: z.iso.date().nullable(),
  endDate: z.iso.date().nullable(),
  sprintState: z.enum(SPRINT_STATES).nullable()
})

// `deleted` names removed sections and completed sprints: card history still shows their names. Only GET lists them.
export const sectionListResponseSchema = z.object({
  items: z.array(sectionResponseSchema),
  deleted: z.array(sectionResponseSchema.pick({ key: true, name: true }).extend({ completed: z.boolean().optional() })).optional(),
  // The section that feeds the board; GET /sections and PATCH /board answer it.
  boardSectionKey: z.string().min(1).max(36).optional(),
  // The project's way of working; in sprint mode the active sprint feeds the board and boardSectionKey is not used.
  mode: z.enum(PROJECT_MODES).optional()
})

/** Answer of DELETE /sections/:key: the sections that are left, and how many cards moved. */
export const sectionDeleteResponseSchema = sectionListResponseSchema.extend({ movedCards: z.int().nonnegative() })

export type SectionResponse = z.output<typeof sectionResponseSchema>
export type SectionListResponse = z.output<typeof sectionListResponseSchema>

// Trimmed first, so a name of only spaces is blank and fails min(1).
export const sectionNameSchema = z.string().trim().min(1).max(50)

/** Body of PATCH /sections/:key. */
export const sectionNameInputSchema = z.object({ name: sectionNameSchema })

/** Body of POST /sections: `type` is a list unless it says sprint, which only a project in sprint mode accepts. */
export const sectionCreateInputSchema = sectionNameInputSchema.extend({ type: z.enum(SECTION_TYPES).optional() })

/** Body of PATCH /sections/:key/type. */
export const sectionTypeInputSchema = z.object({ type: z.enum(SECTION_TYPES) })

export type SectionCreateInput = z.output<typeof sectionCreateInputSchema>
export type SectionTypeInput = z.output<typeof sectionTypeInputSchema>

export type SectionNameInput = z.output<typeof sectionNameInputSchema>

/** Body of PATCH /sections/:key/position: the section goes above `beforeKey`, or to the bottom for null. */
export const moveSectionInputSchema = z.object({ beforeKey: sectionResponseSchema.shape.key.nullable() })

export type MoveSectionInput = z.output<typeof moveSectionInputSchema>

/** Destination for cards leaving a deleted section or a completed sprint. */
export const closeSectionInputSchema = z.object({
  destinationKey: sectionResponseSchema.shape.key.optional().describe('The section the cards go to; required when there are cards to move.')
})

export type CloseSectionInput = z.output<typeof closeSectionInputSchema>

export const startSprintInputSchema = z.object({ name: sectionNameSchema.optional(), endDate: z.iso.date(), tz: z.string().max(100).optional() })
export type StartSprintInput = z.output<typeof startSprintInputSchema>
