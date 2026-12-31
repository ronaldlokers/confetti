import { z } from 'zod'

import { CARD_TYPE_ICON_NAMES, CARD_TYPE_NAME_MAX_LENGTH, CARD_TYPES } from '../constants/card'
import { LABEL_COLORS } from '../constants/project'

// Trimmed first, so a name of only spaces is blank and fails min(1).
export const cardTypeNameSchema = z.string().trim().min(1).max(CARD_TYPE_NAME_MAX_LENGTH)
export const cardTypeLevelSchema = z.enum(CARD_TYPES).describe('`epic` (Collections), `issue` (Main) or `task` (Steps).')
export const cardTypeIconSchema = z.enum(CARD_TYPE_ICON_NAMES).describe('A Tabler icon name without the `i-tabler-` prefix.')
export const cardTypeColorSchema = z.enum(LABEL_COLORS)
const descriptionSchema = z.string().trim().max(500)
export const parentTypeIdsSchema = z.array(z.uuid()).nullable()
  .describe('The card types of the level above that a card of this type may sit under; null allows them all.')
export const parentRequiredSchema = z.boolean()
  .describe('Whether a new card of this type needs a parent. Always true for Steps, false for Collections.')

export const cardTypeResponseSchema = z.object({
  id: z.uuid(),
  level: cardTypeLevelSchema,
  name: cardTypeNameSchema,
  pluralName: cardTypeNameSchema,
  icon: cardTypeIconSchema,
  color: cardTypeColorSchema,
  description: descriptionSchema,
  archived: z.boolean(),
  parentTypeIds: parentTypeIdsSchema,
  parentRequired: parentRequiredSchema,
  // How many cards have the type, archived or not.
  cardCount: z.int().nonnegative()
})

/** Answer of GET /projects/:id/card-types, in menu order. */
export const cardTypeListResponseSchema = z.object({ items: z.array(cardTypeResponseSchema) })

/** Query of GET /card-types: archived types are left out unless `archived=true`. */
export const cardTypeListQuerySchema = z.object({ archived: z.enum(['true', 'false']).optional() })

/** Body of POST /card-types; the type goes last in menus. */
export const cardTypeCreateInputSchema = z.strictObject({
  level: cardTypeLevelSchema,
  name: cardTypeNameSchema,
  pluralName: cardTypeNameSchema,
  icon: cardTypeIconSchema,
  color: cardTypeColorSchema,
  description: descriptionSchema.optional()
})

/** Body of PATCH /card-types/:typeId: edit, archive (true) or restore (false), in any combination. */
export const cardTypeUpdateInputSchema = z.strictObject({
  name: cardTypeNameSchema.optional(),
  pluralName: cardTypeNameSchema.optional(),
  icon: cardTypeIconSchema.optional(),
  color: cardTypeColorSchema.optional(),
  description: descriptionSchema.optional(),
  archived: z.boolean().optional(),
  parentTypeIds: parentTypeIdsSchema.optional(),
  parentRequired: parentRequiredSchema.optional()
}).refine(input => Object.keys(input).length > 0, { message: 'Nothing to change' })

/** Body of PUT /card-types/order: every card type id of the project, archived ones too, in the new menu order. */
export const cardTypeOrderInputSchema = z.strictObject({ ids: z.array(z.uuid()).min(1) })

export type CardTypeResponse = z.output<typeof cardTypeResponseSchema>
export type CardTypeCreateInput = z.input<typeof cardTypeCreateInputSchema>
export type CardTypeUpdateInput = z.input<typeof cardTypeUpdateInputSchema>
