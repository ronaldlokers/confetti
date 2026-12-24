import { z } from 'zod'

import { CARD_STATUSES } from '../constants/card'

export const STATUS_NAME_MAX_LENGTH = 40

// Trimmed first, so a name of only spaces is blank and fails min(1).
export const statusNameSchema = z.string().trim().min(1).max(STATUS_NAME_MAX_LENGTH)

/** One of a project's own statuses; `category` is what overviews and sprint progress count. */
export const projectStatusResponseSchema = z.object({
  id: z.uuid(),
  name: statusNameSchema,
  category: z.enum(CARD_STATUSES),
  position: z.int().positive(),
  // How many cards hold the status.
  cardCount: z.int().nonnegative()
})

/** Answer of GET /projects/:id/statuses, in board order. */
export const projectStatusListResponseSchema = z.object({ items: z.array(projectStatusResponseSchema) })

/** Body of POST /statuses; the status goes last on the board. */
export const statusCreateInputSchema = z.strictObject({ name: statusNameSchema, category: z.enum(CARD_STATUSES) })

/** Body of PATCH /statuses/:statusId; at least one field. */
export const statusUpdateInputSchema = z.strictObject({
  name: statusNameSchema.optional(),
  category: z.enum(CARD_STATUSES).optional()
}).refine(value => value.name !== undefined || value.category !== undefined, 'Nothing to change')

/** Query of DELETE /statuses/:statusId; required when cards hold the status. */
export const statusDeleteQuerySchema = z.object({ moveTo: z.uuid().optional().describe('The status the cards go to; required when cards hold the deleted one.') })

/** Body of PUT /statuses/order: every status id of the project, in the new board order. */
export const statusOrderInputSchema = z.strictObject({ ids: z.array(z.uuid()).min(1) })

export type ProjectStatusResponse = z.output<typeof projectStatusResponseSchema>
export type StatusCreateInput = z.input<typeof statusCreateInputSchema>
export type StatusUpdateInput = z.input<typeof statusUpdateInputSchema>
