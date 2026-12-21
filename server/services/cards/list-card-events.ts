import { and, desc, eq, or, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { readableLinkEvents } from './card-links'
import { cardTimelineEventSchema, type CardTimelineResponse } from '#shared/contracts/card-timeline'

export async function listCardEvents(database: Pick<Database, 'select'>, key: string, ownerId: string, readablePrefixes?: string[]): Promise<CardTimelineResponse | undefined> {
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  const rows = await database
    .select({
      cardId: card.id,
      event: {
        id: domainEvent.id,
        aggregateId: domainEvent.aggregateId,
        type: domainEvent.type,
        version: domainEvent.version,
        payload: domainEvent.payload,
        occurredAt: domainEvent.occurredAt
      },
      actor: { id: user.id, name: user.name }
    })
    .from(card)
    .innerJoin(project, eq(card.projectId, project.id))
    .leftJoin(domainEvent, and(
      eq(domainEvent.projectId, card.projectId),
      eq(domainEvent.aggregateType, 'card'),
      readableLinkEvents(readablePrefixes),
      or(
        eq(domainEvent.aggregateId, sql`${card.id}::text`),
        and(eq(card.type, 'issue'), sql`${domainEvent.payload}->>'parentCardId' = ${card.id}::text`)
      )
    ))
    .leftJoin(user, eq(domainEvent.actorId, user.id))
    .where(and(eq(project.ownerId, ownerId), eq(project.prefix, prefix), eq(card.number, number)))
    .orderBy(desc(domainEvent.occurredAt), desc(domainEvent.id))

  if (!rows.length) return undefined

  return rows.flatMap(({ cardId, event, actor }) => {
    if (!event || !actor) return []
    const parsed = cardTimelineEventSchema.safeParse({ ...event, actor, occurredAt: event.occurredAt.toISOString() })
    if (!parsed.success || parsed.data.type === 'card.subtask.changed') return []
    const entry = parsed.data
    if (event.aggregateId === cardId) return [entry]

    // The subtask may no longer exist. Use only its immutable event identity and snapshot.
    const base = { key, taskId: event.aggregateId, taskKey: entry.payload.key, title: event.payload.title }
    const payload = entry.type === 'card.updated'
      ? { ...base, action: 'updated', changes: entry.payload.changes, previous: entry.payload.previous }
      : entry.type === 'card.moved'
        ? { ...base, action: 'moved', previousPosition: entry.payload.previousPosition, position: entry.payload.position }
        : { ...base, action: entry.type === 'card.created' ? 'created' : 'deleted' }
    const projected = cardTimelineEventSchema.safeParse({ ...entry, type: 'card.subtask.changed', payload })
    return projected.success ? [projected.data] : []
  })
}
