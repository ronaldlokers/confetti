import { z } from 'zod'

import { COMMENT_BODY_MAX_LENGTH } from '../constants/card'

// Same rule as the database check: at least one non-whitespace character.
export const commentBodySchema = z.string().max(COMMENT_BODY_MAX_LENGTH).regex(/\S/, 'Comment cannot be blank')

export const createCommentSchema = z.strictObject({
  body: commentBodySchema
})

export const updateCommentSchema = createCommentSchema

const userSchema = z.object({ id: z.string().min(1), name: z.string() })

/** Everyone who reacted with one emoji, earliest first. */
export const commentReactionSchema = z.object({
  emoji: z.string().min(1),
  users: z.array(userSchema).min(1)
})

/** A deleted comment is a tombstone: body is null, reactions are empty and its retained versions stay hidden. */
export const commentResponseSchema = z.object({
  id: z.uuid(),
  author: userSchema.extend({ agent: z.boolean().optional() }),
  body: commentBodySchema.nullable(),
  createdAt: z.iso.datetime(),
  editedAt: z.iso.datetime().nullable(),
  deletedAt: z.iso.datetime().nullable(),
  reactions: z.array(commentReactionSchema)
})

export const commentListResponseSchema = z.array(commentResponseSchema)

export type CommentResponse = z.infer<typeof commentResponseSchema>
export type CommentReaction = z.infer<typeof commentReactionSchema>
