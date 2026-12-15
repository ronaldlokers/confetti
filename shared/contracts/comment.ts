import { z } from 'zod'

import { COMMENT_BODY_MAX_LENGTH } from '../constants/card'

// Same rule as the database check: at least one non-whitespace character.
export const commentBodySchema = z.string().max(COMMENT_BODY_MAX_LENGTH).regex(/\S/, 'Comment cannot be blank')

export const createCommentSchema = z.strictObject({
  body: commentBodySchema
})

export const updateCommentSchema = createCommentSchema

/** A deleted comment is a tombstone: body is null and its retained versions stay hidden. */
export const commentResponseSchema = z.object({
  id: z.uuid(),
  author: z.object({ id: z.string().min(1), name: z.string() }),
  body: commentBodySchema.nullable(),
  createdAt: z.iso.datetime(),
  editedAt: z.iso.datetime().nullable(),
  deletedAt: z.iso.datetime().nullable()
})

export const commentListResponseSchema = z.array(commentResponseSchema)

export type CommentResponse = z.infer<typeof commentResponseSchema>
