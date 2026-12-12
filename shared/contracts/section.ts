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
