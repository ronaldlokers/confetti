import { and, eq, sql, type SQLWrapper } from 'drizzle-orm'
import type { z } from 'zod'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardAssignee } from '#server/database/schema/card-assignee'
import { cardWatch } from '#server/database/schema/card-watch'
import { cardComment } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { cardWatcherSchema } from '#shared/contracts/card'
import { assertNotArchived } from './archive-card'
import { getCard } from './get-card'
import { findOwnedCard } from './list-comments'
import { CardNotFoundError } from './update-card'

type WatchReason = z.output<typeof cardWatcherSchema>['reason']

/**
 * The first reason that holds for a person to watch a card, null without one. The query must join their card_watch row; a
 * stored choice to stop (`watching` false) wins over the reason, which is up to the caller.
 */
export const watchReason = (projectId: string | SQLWrapper, cardId: string | SQLWrapper, userId: SQLWrapper) => sql<WatchReason | null>`case
  when exists (select 1 from ${domainEvent} where ${domainEvent.projectId} = ${projectId} and ${domainEvent.aggregateType} = 'card'
    and ${domainEvent.aggregateId} = ${cardId}::text and ${domainEvent.type} = 'card.created' and ${domainEvent.actorId} = ${userId}) then 'author'
  when exists (select 1 from ${cardAssignee} where ${cardAssignee.cardId} = ${cardId} and ${cardAssignee.userId} = ${userId}) then 'assignee'
  when exists (select 1 from ${cardComment} where ${cardComment.cardId} = ${cardId} and ${cardComment.authorId} = ${userId}
    and ${cardComment.deletedAt} is null) then 'commented'
  when ${cardWatch.watching} then 'watching'
end`

/**
 * Who watches a card, and why: the project's people and agents who chose to, plus its author, assignees and commenters
 * (deleted comments do not count) unless they chose to stop. By reason, then by name.
 */
export async function listCardWatchers(database: Pick<Database, 'select'>, projectId: string, cardId: string) {
  const reason = watchReason(projectId, cardId, projectMember.userId)
  const rows = await database
    .select({ id: user.id, name: user.name, image: user.image, agent: sql<boolean>`${projectAgent.userId} is not null`, reason })
    .from(projectMember)
    .innerJoin(user, eq(user.id, projectMember.userId))
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
    .leftJoin(cardWatch, and(eq(cardWatch.cardId, cardId), eq(cardWatch.userId, projectMember.userId)))
    .where(and(eq(projectMember.projectId, projectId), sql`${cardWatch.watching} is not false`))
    .orderBy(sql`lower(${user.name})`, user.id)
  return cardWatcherSchema.shape.reason.options.flatMap(option =>
    rows.flatMap(row => row.reason === option ? [{ ...row, reason: option }] : []))
}

/**
 * Stores the actor's own choice to watch a card or to stop, which wins over every automatic reason until they choose
 * again. Everyone in the project may, Viewers included. It is a personal preference, so it writes no event.
 * Throws CardNotFoundError for a card in a project the actor is not in, and for an archived card or project the errors
 * of every other card change.
 */
export async function setCardWatching(database: Pick<Database, 'transaction'>, actorId: string, key: string, watching: boolean) {
  return database.transaction(async (transaction) => {
    const owned = await findOwnedCard(transaction, actorId, key)
    if (!owned) throw new CardNotFoundError()
    const [locked] = await transaction.select({ archivedAt: card.archivedAt }).from(card).where(eq(card.id, owned.id)).for('update')
    if (!locked) throw new CardNotFoundError()
    assertNotArchived(locked)
    await assertProjectNotArchived(transaction, owned.projectId)

    await transaction.insert(cardWatch).values({ projectId: owned.projectId, cardId: owned.id, userId: actorId, watching })
      .onConflictDoUpdate({ target: [cardWatch.cardId, cardWatch.userId], set: { watching } })
    return (await getCard(transaction, key, actorId))!
  })
}
