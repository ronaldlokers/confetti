import { randomUUID } from 'node:crypto'

import { and, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { roleAllows } from '#shared/constants/project'
import { cardComment, cardCommentVersion } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { commentDeletedEventSchema, commentUpdatedEventSchema } from '#shared/events/comment'
import { assertNotArchived } from './archive-card'
import { findOwnedCard, selectComments, toCommentResponse } from './list-comments'
import { addedMentions, notifyCardChange, removeCommentNotifications } from './notify'

export class CommentNotFoundError extends Error {
  constructor() {
    super('Comment not found')
  }
}

export class CommentForbiddenError extends Error {
  constructor(action: 'edit' | 'delete') {
    super(`You cannot ${action} this comment`)
  }
}

export class CommentDeletedError extends Error {
  constructor() {
    super('Comment is deleted')
  }
}

export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/**
 * Locks a comment on a card the actor can open. That is a card in a project they are a Member of; an Owner of the project is also its
 * administrator. Cards are hard-deleted with their comments, so a deleted card's comment is not found.
 */
export async function lockComment(transaction: Transaction, actorId: string, key: string, commentId: string) {
  const owned = await findOwnedCard(transaction, actorId, key, 'member')
  if (!owned) throw new CommentNotFoundError()
  assertNotArchived(owned)
  await assertProjectNotArchived(transaction, owned.projectId)
  const [found] = await transaction.select({
    authorId: cardComment.authorId,
    latestVersion: cardComment.latestVersion,
    deletedAt: cardComment.deletedAt
  })
    .from(cardComment)
    .where(and(eq(cardComment.id, commentId), eq(cardComment.cardId, owned.id)))
    .for('update')
  if (!found) throw new CommentNotFoundError()
  if (found.deletedAt) throw new CommentDeletedError()
  // ponytail: owner = administrator until project roles exist; then look up the actor's role here.
  return { ...found, cardId: owned.id, projectId: owned.projectId, key, isAdministrator: roleAllows(owned.role, 'owner') }
}

export async function respond(transaction: Transaction, commentId: string) {
  const [row] = await selectComments(transaction).where(eq(cardComment.id, commentId))
  return toCommentResponse(row!)
}

/** Appends a version to the actor's own comment, with a comment.updated event, in one transaction. */
export async function editComment(database: Pick<Database, 'transaction'>, actorId: string, key: string, commentId: string, body: string) {
  return database.transaction(async (transaction) => {
    const found = await lockComment(transaction, actorId, key, commentId)
    // Authors only: administrators may delete someone else's comment but never put words in it.
    if (found.authorId !== actorId) throw new CommentForbiddenError('edit')

    const [previous] = await transaction.select({ body: cardCommentVersion.body }).from(cardCommentVersion)
      .where(and(eq(cardCommentVersion.commentId, commentId), eq(cardCommentVersion.version, found.latestVersion)))
    const version = found.latestVersion + 1
    const [created] = await transaction.insert(cardCommentVersion)
      .values({ commentId, version, body, editorId: actorId })
      .returning({ createdAt: cardCommentVersion.createdAt })
    await transaction.update(cardComment).set({ latestVersion: version }).where(eq(cardComment.id, commentId))
    const event = commentUpdatedEventSchema.parse({
      id: randomUUID(),
      type: 'comment.updated',
      version: 1,
      actorId,
      projectId: found.projectId,
      aggregateType: 'card_comment',
      aggregateId: commentId,
      payload: { cardId: found.cardId, key: found.key, version },
      occurredAt: created!.createdAt
    })
    await transaction.insert(domainEvent).values(event)
    await notifyCardChange(transaction, found.cardId, [event], addedMentions(body, previous!.body))
    return respond(transaction, commentId)
  })
}

/** Soft-deletes a comment, keeping its versions, and removes its notifications, with a comment.deleted event, in one transaction. */
export async function deleteComment(database: Pick<Database, 'transaction'>, actorId: string, key: string, commentId: string) {
  return database.transaction(async (transaction) => {
    const found = await lockComment(transaction, actorId, key, commentId)
    if (found.authorId !== actorId && !found.isAdministrator) throw new CommentForbiddenError('delete')

    const [deleted] = await transaction.update(cardComment)
      .set({ deletedAt: sql`now()`, deletedById: actorId })
      .where(eq(cardComment.id, commentId))
      .returning({ deletedAt: cardComment.deletedAt })
    await transaction.insert(domainEvent).values(commentDeletedEventSchema.parse({
      id: randomUUID(),
      type: 'comment.deleted',
      version: 1,
      actorId,
      projectId: found.projectId,
      aggregateType: 'card_comment',
      aggregateId: commentId,
      payload: { cardId: found.cardId, key: found.key },
      occurredAt: deleted!.deletedAt
    }))
    await removeCommentNotifications(transaction, found.projectId, commentId)
    return respond(transaction, commentId)
  })
}
