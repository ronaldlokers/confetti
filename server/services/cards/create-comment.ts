import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { cardComment, cardCommentVersion } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { commentCreatedEventSchema } from '#shared/events/comment'
import { assertNotArchived } from './archive-card'
import { findOwnedCard, selectComments, toCommentResponse } from './list-comments'
import { addedMentions, notifyCardChange } from './notify'
import { CardNotFoundError } from './update-card'

/**
 * Adds a comment to a card the actor owns, with its Markdown as version 1 and a comment.created event, in one
 * transaction. The database refuses a blank body or one over COMMENT_BODY_MAX_LENGTH. Throws CardNotFoundError otherwise.
 */
export async function createComment(database: Pick<Database, 'transaction'>, actorId: string, key: string, body: string) {
  return database.transaction(async (transaction) => {
    const owned = await findOwnedCard(transaction, actorId, key, 'member')
    if (!owned) throw new CardNotFoundError()
    assertNotArchived(owned)
    await assertProjectNotArchived(transaction, owned.projectId)

    const [comment] = await transaction.insert(cardComment)
      .values({ cardId: owned.id, authorId: actorId })
      .returning()
    await transaction.insert(cardCommentVersion)
      .values({ commentId: comment!.id, version: 1, body, editorId: actorId })
    const event = commentCreatedEventSchema.parse({
      id: randomUUID(),
      type: 'comment.created',
      version: 1,
      actorId,
      projectId: owned.projectId,
      aggregateType: 'card_comment',
      aggregateId: comment!.id,
      payload: { cardId: owned.id, key },
      occurredAt: comment!.createdAt
    })
    await transaction.insert(domainEvent).values(event)
    await notifyCardChange(transaction, owned.id, [event], addedMentions(body))

    const [created] = await selectComments(transaction).where(eq(cardComment.id, comment!.id))
    return toCommentResponse(created!)
  })
}
