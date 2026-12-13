import { z } from 'zod'

export const sectionResponseSchema = z.object({
  // The value `card.backlogSection` holds: inbox, refined, ready, or a uuid for sections added later.
  key: z.string().min(1).max(36),
  name: z.string().min(1).max(100),
  position: z.int().nonnegative()
})

// `deleted` names the sections the owner removed: card history still shows their names. Only GET lists them.
export const sectionListResponseSchema = z.object({
  items: z.array(sectionResponseSchema),
  deleted: z.array(sectionResponseSchema.pick({ key: true, name: true })).optional(),
  // The section that feeds the board; GET /sections and PATCH /board answer it.
  boardSectionKey: z.string().min(1).max(36).optional()
})

export type SectionResponse = z.output<typeof sectionResponseSchema>
export type SectionListResponse = z.output<typeof sectionListResponseSchema>

// Trimmed first, so a name of only spaces is blank and fails min(1).
export const sectionNameSchema = z.string().trim().min(1).max(50)

/** Body of POST /sections and PATCH /sections/:key. */
export const sectionNameInputSchema = z.object({ name: sectionNameSchema })

export type SectionNameInput = z.output<typeof sectionNameInputSchema>

/** Body of PATCH /sections/:key/position: the section goes above `beforeKey`, or to the bottom for null. */
export const moveSectionInputSchema = z.object({ beforeKey: sectionResponseSchema.shape.key.nullable() })

export type MoveSectionInput = z.output<typeof moveSectionInputSchema>

/** Query of DELETE /sections/:key: where the cards go; required when the section holds any. */
export const deleteSectionInputSchema = z.object({ destinationKey: sectionResponseSchema.shape.key.optional() })

export type DeleteSectionInput = z.output<typeof deleteSectionInputSchema>
