import { and, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardComment, cardCommentVersion } from '#server/database/schema/comment'
import { project } from '#server/database/schema/project'
import { cardKeySchema } from '#shared/contracts/card'
import { CardNotFoundError } from './update-card'

/**
 * Adds a comment to a card the actor owns, with its Markdown as version 1, in one transaction.
 * The database refuses a blank body or one over COMMENT_BODY_MAX_LENGTH. Throws CardNotFoundError otherwise.
 */
export async function createComment(database: Pick<Database, 'transaction'>, actorId: string, key: string, body: string) {
  if (!cardKeySchema.safeParse(key).success) throw new CardNotFoundError()
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  return database.transaction(async (transaction) => {
    const [owned] = await transaction.select({ id: card.id }).from(card)
      .innerJoin(project, eq(card.projectId, project.id))
      .where(and(eq(project.ownerId, actorId), eq(project.prefix, prefix), eq(card.number, number)))
      .limit(1)
    if (!owned) throw new CardNotFoundError()

    const [comment] = await transaction.insert(cardComment)
      .values({ cardId: owned.id, authorId: actorId })
      .returning()
    const [version] = await transaction.insert(cardCommentVersion)
      .values({ commentId: comment!.id, version: 1, body, editorId: actorId })
      .returning()
    return { ...comment!, body: version!.body, editorId: version!.editorId, editedAt: version!.createdAt }
  })
}
