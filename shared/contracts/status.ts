import { z } from 'zod'

import { CARD_STATUSES } from '../constants/card'

/** One of a project's own statuses; `category` is what overviews and sprint progress count. */
export const projectStatusResponseSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(40),
  category: z.enum(CARD_STATUSES),
  position: z.int().positive()
})

/** Answer of GET /projects/:id/statuses, in board order. */
export const projectStatusListResponseSchema = z.object({ items: z.array(projectStatusResponseSchema) })

export type ProjectStatusResponse = z.output<typeof projectStatusResponseSchema>
