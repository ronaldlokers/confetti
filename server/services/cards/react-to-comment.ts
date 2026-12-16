import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { cardCommentReaction } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { commentReactionEventSchema } from '#shared/events/comment'
import { lockComment, respond } from './change-comment'

/**
 * Adds (on) or removes the actor's reaction with one emoji to a comment on a card they can open, their own comments
 * included, and answers the comment. Idempotent: only a change is recorded as an event. The caller checks the emoji
 * against REACTION_EMOJI. A deleted comment throws CommentDeletedError.
 */
export async function setReaction(database: Pick<Database, 'transaction'>, actorId: string, key: string, commentId: string, emoji: string, on: boolean) {
  return database.transaction(async (transaction) => {
    const found = await lockComment(transaction, actorId, key, commentId)
    const changed = on
      ? await transaction.insert(cardCommentReaction).values({ commentId, userId: actorId, emoji }).onConflictDoNothing()
          .returning({ at: cardCommentReaction.createdAt })
      : await transaction.delete(cardCommentReaction)
          .where(and(eq(cardCommentReaction.commentId, commentId), eq(cardCommentReaction.userId, actorId), eq(cardCommentReaction.emoji, emoji)))
          .returning({ at: cardCommentReaction.createdAt })
    if (changed.length) {
      await transaction.insert(domainEvent).values(commentReactionEventSchema.parse({
        id: randomUUID(),
        type: on ? 'comment.reaction_added' : 'comment.reaction_removed',
        version: 1,
        actorId,
        projectId: found.projectId,
        aggregateType: 'card_comment',
        aggregateId: commentId,
        payload: { cardId: found.cardId, key, emoji },
        occurredAt: on ? changed[0]!.at : new Date()
      }))
    }
    return respond(transaction, commentId)
  })
}
