import { z } from 'zod'

import { CARD_BACKLOG_SECTIONS, CARD_STATUSES, CARD_TYPES } from '../constants/card'
import { PROJECT_PREFIX_REGEX } from '../constants/project'

export const cardTitleSchema = z.string().trim().min(1).max(200)
export const cardDescriptionSchema = z.string().max(10_000)
const cardBacklogSectionSchema = z.enum(CARD_BACKLOG_SECTIONS)
export const cardStatusSchema = z.enum(CARD_STATUSES)
export const cardTypeSchema = z.enum(CARD_TYPES)
export const cardKeySchema = z.string().refine((value) => {
  const separator = value.lastIndexOf('-')

  return PROJECT_PREFIX_REGEX.test(value.slice(0, separator))
    && /^[1-9]\d*$/.test(value.slice(separator + 1))
})

export const createCardSchema = z.strictObject({
  title: cardTitleSchema,
  description: cardDescriptionSchema
    .nullable()
    .optional()
    .transform(value => value === undefined || value === '' ? null : value),
  backlogSection: cardBacklogSectionSchema.default('inbox')
})

export const createTaskSchema = z.strictObject({
  title: cardTitleSchema
})

export const moveTaskSchema = z.strictObject({
  beforeTaskKey: cardKeySchema.nullable()
})

export const moveCardSchema = z.strictObject({
  backlogSection: cardBacklogSectionSchema,
  beforeCardKey: cardKeySchema.nullable(),
  status: cardStatusSchema.optional()
})

export const updateCardSchema = z.strictObject({
  title: cardTitleSchema.optional(),
  description: z.preprocess(
    value => value === '' ? null : value,
    cardDescriptionSchema.nullable().optional()
  ),
  status: cardStatusSchema.optional()
}).refine(value => Object.values(value).some(value => value !== undefined), 'At least one card field is required')

export const moveBacklogCardsSchema = z.strictObject({
  fromSection: cardBacklogSectionSchema,
  toSection: cardBacklogSectionSchema,
  cardKeys: z.array(cardKeySchema).min(1).refine(keys => new Set(keys).size === keys.length)
})

export const cardResponseSchema = z.object({
  id: z.uuid(),
  key: cardKeySchema,
  type: cardTypeSchema.default('issue'),
  parentCardId: z.uuid().nullable().default(null),
  parentCardKey: cardKeySchema.nullable().default(null),
  title: cardTitleSchema,
  description: cardDescriptionSchema.nullable(),
  backlogSection: cardBacklogSectionSchema,
  status: cardStatusSchema,
  rank: z.int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
})

export const cardDetailResponseSchema = cardResponseSchema.extend({
  project: z.object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(100)
  }),
  tasks: z.array(cardResponseSchema.omit({ description: true })).default([])
})

export const cardSummaryResponseSchema = cardResponseSchema.omit({
  description: true
}).extend({
  hasSubtasks: z.boolean().optional()
})

export const cardListResponseSchema = z.array(cardSummaryResponseSchema)

export const moveBacklogCardsResponseSchema = z.object({
  cards: cardListResponseSchema
})

export type CreateCardInput = z.output<typeof createCardSchema>
export type CreateTaskInput = z.output<typeof createTaskSchema>
export type MoveTaskInput = z.output<typeof moveTaskSchema>
export type MoveCardInput = z.output<typeof moveCardSchema>
export type UpdateCardInput = z.output<typeof updateCardSchema>
export type MoveBacklogCardsInput = z.output<typeof moveBacklogCardsSchema>
export type CardResponse = z.output<typeof cardResponseSchema>
export type CardDetailResponse = z.output<typeof cardDetailResponseSchema>
export type CardSummaryResponse = z.output<typeof cardSummaryResponseSchema>
