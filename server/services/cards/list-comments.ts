import { and, asc, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardComment, cardCommentReaction, cardCommentVersion } from '#server/database/schema/comment'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { requireProjectRole } from '#server/services/projects/project-access'
import type { ProjectMemberRole } from '#shared/constants/project'
import { cardKeySchema } from '#shared/contracts/card'
import { commentResponseSchema, type CommentReaction, type CommentResponse } from '#shared/contracts/comment'

type Query = Pick<Database, 'select'>

/** Looks up a card by key in a project where the actor has at least `minimum` role; 403 when the role is lower. */
export async function findOwnedCard(database: Query, ownerId: string, key: string, minimum: ProjectMemberRole = 'viewer') {
  if (!cardKeySchema.safeParse(key).success) return undefined
  const separator = key.lastIndexOf('-')
  const access = await requireProjectRole(database, ownerId, { prefix: key.slice(0, separator) }, minimum)
  if (!access) return undefined
  const [owned] = await database.select({ id: card.id, projectId: card.projectId, archivedAt: card.archivedAt }).from(card)
    .innerJoin(project, eq(card.projectId, project.id))
    .where(and(eq(project.prefix, key.slice(0, separator)), eq(card.number, Number(key.slice(separator + 1)))))
    .limit(1)
  return owned && { ...owned, role: access.role }
}

/**
 * A comment's reactions grouped by emoji, in the order each emoji was first used, people earliest first. The inner
 * "user" shadows the author join of the outer query.
 */
const reactions = sql<CommentReaction[]>`(
  select coalesce(json_agg(json_build_object('emoji', grouped.emoji, 'users', grouped.users) order by grouped.first_at, grouped.emoji), '[]'::json)
  from (
    select ${cardCommentReaction.emoji} as emoji, min(${cardCommentReaction.createdAt}) as first_at,
      json_agg(json_build_object('id', ${user.id}, 'name', ${user.name}) order by ${cardCommentReaction.createdAt}, ${user.id}) as users
    from ${cardCommentReaction}
    inner join ${user} on ${user.id} = ${cardCommentReaction.userId}
    where ${cardCommentReaction.commentId} = ${cardComment.id}
    group by ${cardCommentReaction.emoji}
  ) grouped
)`

/** The latest version of comments, with their author and reactions, oldest first. */
export function selectComments(database: Query) {
  return database.select({
    id: cardComment.id,
    author: { id: user.id, name: user.name, agent: sql<boolean>`${projectAgent.userId} is not null` },
    body: cardCommentVersion.body,
    latestVersion: cardComment.latestVersion,
    createdAt: cardComment.createdAt,
    versionCreatedAt: cardCommentVersion.createdAt,
    deletedAt: cardComment.deletedAt,
    reactions
  })
    .from(cardComment)
    .innerJoin(cardCommentVersion, and(
      eq(cardCommentVersion.commentId, cardComment.id),
      eq(cardCommentVersion.version, cardComment.latestVersion)
    ))
    .innerJoin(user, eq(cardComment.authorId, user.id))
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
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
    deletedAt: row.deletedAt?.toISOString() ?? null,
    reactions: row.deletedAt ? [] : row.reactions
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
