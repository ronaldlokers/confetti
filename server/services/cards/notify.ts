import { and, eq, inArray, isNull } from 'drizzle-orm'

import type { Database } from '#server/database'
import { domainEvent } from '#server/database/schema/domain-event'
import { notification } from '#server/database/schema/notification'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import type { NotificationReason } from '#shared/constants/notification'
import type { DomainEvent } from '#shared/events/domain-event'
import { listCardWatchers } from './card-watchers'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

/**
 * The ids of the people `text` mentions and `previous` does not.
 * ponytail: a regex, so a mention written inside a code block counts too; parse the Markdown if that ever bothers anyone.
 */
export function addedMentions(text: string | null, previous: string | null = null) {
  const ids = (markdown: string | null) => [...(markdown ?? '').matchAll(/\[@[^\]\n]+\]\(\/people\/([\w-]+)\)/g)].map(match => match[1]!)
  const before = ids(previous)
  return [...new Set(ids(text))].filter(id => !before.includes(id))
}

// What the Watch button promises: new comments, status changes and assignments.
const tellsWatchers = ({ type, payload }: DomainEvent) => type === 'comment.created'
  || type === 'card.assignee.added' || type === 'card.assignee.removed'
  || (type === 'card.updated' && 'statusId' in (payload.changes as object))

/**
 * Creates the notifications for one change to a card, in the change's own transaction. `events` are the domain events the
 * change wrote; `mentioned` are the people newly mentioned in the text of the first one. Each person gets at most one
 * notification, for their strongest reason. The actor, agents and people outside the project get none. Mentions and
 * assignments also reach someone who stopped watching the card.
 */
export async function notifyCardChange(transaction: Transaction, cardId: string, events: DomainEvent[], mentioned: string[] = []) {
  const [first] = events
  if (!first) return
  const { actorId, projectId } = first

  // Filled strongest reason first; a person keeps the first one they get.
  const recipients = new Map<string, { eventId: string, reason: NotificationReason }>()
  const add = (userId: string, event: DomainEvent, reason: NotificationReason) => {
    if (userId !== actorId && !recipients.has(userId)) recipients.set(userId, { eventId: event.id, reason })
  }
  for (const userId of mentioned) add(userId, first, 'mentioned')
  for (const event of events) if (event.type === 'card.assignee.added') add(event.payload.userId as string, event, 'assigned')
  for (const event of events) if (event.type === 'card.assignee.removed') add(event.payload.userId as string, event, 'unassigned')
  const watched = events.find(tellsWatchers)
  if (watched) for (const { id } of await listCardWatchers(transaction, projectId, cardId)) add(id, watched, 'watching')
  if (recipients.size === 0) return

  // The lock keeps someone from leaving the project between this check and the insert, which would fail the whole change.
  const people = await transaction.select({ userId: projectMember.userId }).from(projectMember)
    .leftJoin(projectAgent, eq(projectAgent.userId, projectMember.userId))
    .where(and(eq(projectMember.projectId, projectId), inArray(projectMember.userId, [...recipients.keys()]), isNull(projectAgent.userId)))
    .orderBy(projectMember.userId)
    .for('key share', { of: projectMember })
  if (people.length === 0) return
  await transaction.insert(notification).values(people.map(({ userId }) => ({ projectId, cardId, userId, ...recipients.get(userId)! })))
}

/** Removes every notification about a comment, for when it is deleted. */
export async function removeCommentNotifications(transaction: Transaction, projectId: string, commentId: string) {
  await transaction.delete(notification).where(inArray(notification.eventId, transaction.select({ id: domainEvent.id }).from(domainEvent)
    .where(and(eq(domainEvent.projectId, projectId), eq(domainEvent.aggregateType, 'card_comment'), eq(domainEvent.aggregateId, commentId)))))
}
