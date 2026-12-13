import { z } from 'zod'

export const sectionResponseSchema = z.object({
  // The value `card.backlogSection` holds: inbox, refined, ready, or a uuid for sections added later.
  key: z.string().min(1).max(36),
  name: z.string().min(1).max(100),
  position: z.int().nonnegative()
})

export const sectionListResponseSchema = z.object({ items: z.array(sectionResponseSchema) })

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
