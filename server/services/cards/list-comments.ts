import { and, asc, eq } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardComment, cardCommentVersion } from '#server/database/schema/comment'
import { project } from '#server/database/schema/project'
import { cardKeySchema } from '#shared/contracts/card'
import { commentResponseSchema, type CommentResponse } from '#shared/contracts/comment'

type Query = Pick<Database, 'select'>

/** Looks up a card the actor owns by key. */
export async function findOwnedCard(database: Query, ownerId: string, key: string) {
  if (!cardKeySchema.safeParse(key).success) return undefined
  const separator = key.lastIndexOf('-')
  const [owned] = await database.select({ id: card.id, projectId: card.projectId }).from(card)
    .innerJoin(project, eq(card.projectId, project.id))
    .where(and(eq(project.ownerId, ownerId), eq(project.prefix, key.slice(0, separator)), eq(card.number, Number(key.slice(separator + 1)))))
    .limit(1)
  return owned
}

/** The latest version of comments, with their author, oldest first. */
export function selectComments(database: Query) {
  return database.select({
    id: cardComment.id,
    author: { id: user.id, name: user.name },
    body: cardCommentVersion.body,
    latestVersion: cardComment.latestVersion,
    createdAt: cardComment.createdAt,
    versionCreatedAt: cardCommentVersion.createdAt,
    deletedAt: cardComment.deletedAt
  })
    .from(cardComment)
    .innerJoin(cardCommentVersion, and(
      eq(cardCommentVersion.commentId, cardComment.id),
      eq(cardCommentVersion.version, cardComment.latestVersion)
    ))
    .innerJoin(user, eq(cardComment.authorId, user.id))
    .orderBy(asc(cardComment.createdAt), asc(cardComment.id))
    .$dynamic()
}

type CommentRow = Awaited<ReturnType<typeof selectComments>>[number]

export function toCommentResponse(row: CommentRow): CommentResponse {
  return commentResponseSchema.parse({
    id: row.id,
    author: row.author,
    body: row.deletedAt ? null : row.body,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.latestVersion > 1 ? row.versionCreatedAt.toISOString() : null,
    deletedAt: row.deletedAt?.toISOString() ?? null
  })
}

/** Comments of a card the actor owns, oldest first; undefined when the card is not found. */
// ponytail: unpaginated, add a cursor like the project timeline once discussions grow large.
export async function listComments(database: Query, ownerId: string, key: string): Promise<CommentResponse[] | undefined> {
  const owned = await findOwnedCard(database, ownerId, key)
  if (!owned) return undefined
  const rows = await selectComments(database).where(eq(cardComment.cardId, owned.id))
  return rows.map(toCommentResponse)
}
