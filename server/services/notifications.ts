import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardWatch } from '#server/database/schema/card-watch'
import { cardComment, cardCommentVersion } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { notification } from '#server/database/schema/notification'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { decodeCursor, encodeCursor } from '#server/services/projects/list-project-timeline'
import { notificationListSchema, type NotificationListResponse, type NotificationQuery, type NotificationResponse } from '#shared/contracts/notification'
import { watchReason } from './cards/card-watchers'
import { excerpt } from './cards/notify'

type StatusPayload = { status?: string, statusName?: string, description?: string | null }

/** What a watched card's event is called; a mention or the reader's own assignment goes by its reason instead. */
function watchedKind(type: string): NotificationResponse['kind'] {
  if (type === 'card.assignee.added') return 'assigned'
  if (type === 'card.assignee.removed') return 'unassigned'
  return type === 'comment.created' ? 'commented' : 'status'
}

const statusOf = ({ status, statusName }: StatusPayload = {}) => ({ category: status, name: statusName ?? null })

/** For an API token, only the notifications of the projects it reaches. */
const within = (projectIds?: string[]) => projectIds && inArray(notification.projectId, projectIds)

/** A person's notifications, newest first, with their total of unread ones. Throws InvalidTimelineCursorError for a bad `before`. */
export async function listNotifications(
  database: Pick<Database, 'select'>,
  userId: string,
  { limit, before, unread, project: only }: NotificationQuery,
  projectIds?: string[]
): Promise<NotificationListResponse> {
  const reached = and(eq(notification.userId, userId), within(projectIds), only ? eq(notification.projectId, only) : undefined)
  const cursor = before ? decodeCursor(before) : undefined
  const assignee = database.select({ id: user.id, name: user.name }).from(user).as('assignee')
  const rows = await database
    .select({
      id: notification.id,
      reason: notification.reason,
      readAt: notification.readAt,
      createdAt: notification.createdAt,
      createdAtText: sql<string>`${notification.createdAt}::text`,
      type: domainEvent.type,
      payload: domainEvent.payload,
      actor: { id: user.id, name: user.name, agent: sql<boolean>`${projectAgent.userId} is not null` },
      person: { id: assignee.id, name: assignee.name },
      prefix: project.prefix,
      number: card.number,
      title: card.title,
      commentId: cardComment.id,
      commentBody: cardCommentVersion.body,
      watching: sql<boolean>`${card.archivedAt} is null and ${project.archivedAt} is null
        and coalesce(${cardWatch.watching}, ${watchReason(notification.projectId, notification.cardId, notification.userId)} is not null)`
    })
    .from(notification)
    .innerJoin(domainEvent, eq(domainEvent.id, notification.eventId))
    .innerJoin(user, eq(user.id, domainEvent.actorId))
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
    .innerJoin(card, eq(card.id, notification.cardId))
    .innerJoin(project, eq(project.id, notification.projectId))
    .leftJoin(assignee, and(sql`${domainEvent.type} like 'card.assignee.%'`, eq(assignee.id, sql`${domainEvent.payload}->>'userId'`)))
    .leftJoin(cardComment, eq(cardComment.id, sql`case when ${domainEvent.aggregateType} = 'card_comment' then ${domainEvent.aggregateId}::uuid end`))
    .leftJoin(cardCommentVersion, and(eq(cardCommentVersion.commentId, cardComment.id), eq(cardCommentVersion.version, cardComment.latestVersion)))
    .leftJoin(cardWatch, and(eq(cardWatch.cardId, notification.cardId), eq(cardWatch.userId, notification.userId)))
    .where(and(
      reached,
      unread ? isNull(notification.readAt) : undefined,
      cursor ? sql`(${notification.createdAt}, ${notification.id}) < (${cursor.occurredAt}::timestamptz, ${cursor.id}::uuid)` : undefined
    ))
    .orderBy(desc(notification.createdAt), desc(notification.id))
    .limit(limit + 1)
  const [total] = await database.select({ unread: count() }).from(notification)
    .where(and(reached, isNull(notification.readAt)))

  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return notificationListSchema.parse({
    items: page.map(({ reason, type, payload, prefix, number, title, commentBody, readAt, createdAt, ...row }) => {
      const kind = reason === 'watching' ? watchedKind(type) : reason
      const changes = payload.changes as StatusPayload | undefined
      const text = commentBody ?? changes?.description ?? (payload as StatusPayload).description ?? null
      return {
        ...row,
        kind,
        card: { key: `${prefix}-${number}`, title },
        excerpt: kind === 'mentioned' || kind === 'commented' ? excerpt(text, userId) : null,
        status: kind === 'status' ? { from: statusOf(payload.previous as StatusPayload), to: statusOf(changes) } : null,
        read: readAt !== null,
        createdAt: createdAt.toISOString()
      }
    }),
    nextCursor: rows.length > limit && last ? encodeCursor(last.createdAtText, last.id) : null,
    unread: total!.unread
  })
}

/** Whether the person has this notification in one of these projects. */
export async function hasNotification(database: Pick<Database, 'select'>, userId: string, id: string, projectIds: string[]) {
  const found = await database.select({ id: notification.id }).from(notification)
    .where(and(eq(notification.id, id), eq(notification.userId, userId), within(projectIds)))
  return found.length > 0
}

/** Marks one of the person's notifications read or unread; false when it is not theirs, or outside `projectIds`. */
export async function setNotificationRead(database: Pick<Database, 'update'>, userId: string, id: string, read: boolean, projectIds?: string[]) {
  const updated = await database.update(notification)
    // Reading it again keeps the first time.
    .set({ readAt: read ? sql`coalesce(${notification.readAt}, now())` : null })
    .where(and(eq(notification.id, id), eq(notification.userId, userId), within(projectIds)))
    .returning({ id: notification.id })
  return updated.length > 0
}

export async function markAllNotificationsRead(database: Pick<Database, 'update'>, userId: string, projectIds?: string[]) {
  await database.update(notification).set({ readAt: sql`now()` })
    .where(and(eq(notification.userId, userId), isNull(notification.readAt), within(projectIds)))
}
