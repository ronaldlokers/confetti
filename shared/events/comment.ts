import { z } from 'zod'

import { cardResponseSchema } from '../contracts/card'

/** Identifiers only: the Markdown stays in card_comment_version. */
export const commentCreatedEventSchema = z.strictObject({
  id: z.uuid(),
  type: z.literal('comment.created'),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('card_comment'),
  aggregateId: z.uuid(),
  payload: z.strictObject({
    cardId: z.uuid(),
    key: cardResponseSchema.shape.key
  }),
  occurredAt: z.date()
})
