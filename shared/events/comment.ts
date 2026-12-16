import { z } from 'zod'

import { cardResponseSchema } from '../contracts/card'

const commentEventBase = {
  id: z.uuid(),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('card_comment'),
  aggregateId: z.uuid(),
  occurredAt: z.date()
}

const commentEventPayload = {
  cardId: z.uuid(),
  key: cardResponseSchema.shape.key
}

/** Identifiers only: the Markdown stays in card_comment_version. */
export const commentCreatedEventSchema = z.strictObject({
  ...commentEventBase,
  type: z.literal('comment.created'),
  payload: z.strictObject(commentEventPayload)
})

/** version names the card_comment_version the edit appended. */
export const commentUpdatedEventSchema = z.strictObject({
  ...commentEventBase,
  type: z.literal('comment.updated'),
  payload: z.strictObject({ ...commentEventPayload, version: z.int().min(2) })
})

export const commentDeletedEventSchema = z.strictObject({
  ...commentEventBase,
  type: z.literal('comment.deleted'),
  payload: z.strictObject(commentEventPayload)
})

/** Reactions are recorded but stay out of the activity timeline, which reads card events only. */
export const commentReactionEventSchema = z.strictObject({
  ...commentEventBase,
  type: z.enum(['comment.reaction_added', 'comment.reaction_removed']),
  payload: z.strictObject({ ...commentEventPayload, emoji: z.string().min(1) })
})
