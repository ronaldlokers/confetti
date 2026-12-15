import { z } from 'zod'

import { LABEL_COLORS, LABEL_NAME_MAX_LENGTH } from '../constants/project'

// Trimmed first, so a name of only spaces is blank and fails min(1).
export const labelNameSchema = z.string().trim().min(1).max(LABEL_NAME_MAX_LENGTH)
// Only palette names: the UI maps each to a --swatch-<name> token, never to a CSS colour from the client.
export const labelColorSchema = z.enum(LABEL_COLORS)

export const labelResponseSchema = z.object({
  id: z.uuid(),
  name: labelNameSchema,
  color: labelColorSchema,
  archived: z.boolean(),
  // How many cards carry the label, archived or not.
  cardCount: z.int().nonnegative()
})

export const labelListResponseSchema = z.object({ items: z.array(labelResponseSchema) })

/** Query of GET /labels: archived labels are left out unless `archived=true`. */
export const labelListQuerySchema = z.object({ archived: z.enum(['true', 'false']).optional() })

/** Body of POST /labels; the colour defaults to slate. */
export const labelCreateInputSchema = z.strictObject({ name: labelNameSchema, color: labelColorSchema.optional() })

/** Body of PATCH /labels/:labelId: rename, recolour, archive (true) or restore (false), in any combination. */
export const labelUpdateInputSchema = z.strictObject({
  name: labelNameSchema.optional(),
  color: labelColorSchema.optional(),
  archived: z.boolean().optional()
}).refine(input => Object.keys(input).length > 0, { message: 'Nothing to change' })

export type LabelResponse = z.output<typeof labelResponseSchema>
export type LabelListResponse = z.output<typeof labelListResponseSchema>
export type LabelCreateInput = z.output<typeof labelCreateInputSchema>
export type LabelUpdateInput = z.output<typeof labelUpdateInputSchema>
