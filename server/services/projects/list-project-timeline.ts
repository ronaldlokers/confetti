import { and, desc, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { assigneeDescriber, isAssigneeEvent } from '#server/services/cards/list-card-events'
import { isProjectMember } from '#server/services/projects/project-access'
import {
  projectTimelineEventSchema,
  type ProjectTimelineQuery,
  type ProjectTimelineResponse
} from '#shared/contracts/project-timeline'

// Postgres keeps microseconds, JS Dates only milliseconds, so the cursor carries the raw timestamp text.
const timestampPattern = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?[+-]\d\d(:\d\d)?$/
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class InvalidTimelineCursorError extends Error {
  constructor() {
    super('Invalid timeline cursor')
    this.name = 'InvalidTimelineCursorError'
  }
}

/** Reads a cursor of encodeCursor; throws InvalidTimelineCursorError when it is not one. */
export function decodeCursor(cursor: string): { occurredAt: string, id: string } {
  try {
    const [occurredAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as unknown[]
    if (typeof occurredAt === 'string' && typeof id === 'string' && timestampPattern.test(occurredAt) && uuidPattern.test(id)) {
      return { occurredAt, id }
    }
  } catch { /* fall through */ }
  throw new InvalidTimelineCursorError()
}

/** The place of a row in a list ordered by time, then id. `occurredAt` is the raw timestamp text. */
export const encodeCursor = (occurredAt: string, id: string) => Buffer.from(JSON.stringify([occurredAt, id])).toString('base64url')

export async function listProjectTimeline(
  database: Pick<Database, 'select'>,
  projectId: string,
  ownerId: string,
  { limit, before }: ProjectTimelineQuery
): Promise<ProjectTimelineResponse | undefined> {
  const cursor = before ? decodeCursor(before) : undefined

  const [owned] = await database
    .select({ prefix: project.prefix })
    .from(project)
    .where(and(eq(project.id, projectId), isProjectMember(ownerId)))
    .limit(1)

  if (!owned) return undefined

  const occurredAtText = sql<string>`${domainEvent.occurredAt}::text`
  const rows = await database
    .select({
      event: {
        id: domainEvent.id,
        aggregateId: domainEvent.aggregateId,
        aggregateType: domainEvent.aggregateType,
        type: domainEvent.type,
        version: domainEvent.version,
        payload: domainEvent.payload,
        occurredAt: domainEvent.occurredAt
      },
      occurredAtText,
      actor: { id: user.id, name: user.name, agent: sql<boolean>`${projectAgent.userId} is not null` },
      card: { type: card.type, title: card.title, number: card.number }
    })
    .from(domainEvent)
    .innerJoin(user, eq(domainEvent.actorId, user.id))
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
    .leftJoin(card, and(
      eq(domainEvent.aggregateType, 'card'),
      eq(domainEvent.projectId, card.projectId),
      sql`${domainEvent.aggregateId} = ${card.id}::text`
    ))
    .where(and(
      eq(domainEvent.projectId, projectId),
      cursor
        ? sql`(${domainEvent.occurredAt}, ${domainEvent.id}) < (${cursor.occurredAt}::timestamptz, ${cursor.id}::uuid)`
        : undefined
    ))
    .orderBy(desc(domainEvent.occurredAt), desc(domainEvent.id))
    .limit(limit + 1)

  const hasMore = rows.length > limit
  const page = rows.slice(0, limit)
  const last = page.at(-1)

  const describeAssignee = await assigneeDescriber(database, page.flatMap(({ event }) => isAssigneeEvent(event.type) ? [event.payload] : []))

  const events = page.flatMap(({ event, actor, card: current }) => {
    const parsed = projectTimelineEventSchema.safeParse({
      ...event,
      payload: isAssigneeEvent(event.type) ? describeAssignee(event.payload) : event.payload,
      actor,
      occurredAt: event.occurredAt.toISOString(),
      aggregate: { type: event.aggregateType, id: event.aggregateId },
      card: current ? { key: `${owned.prefix}-${current.number}`, title: current.title, type: current.type } : null
    })
    return parsed.success ? [parsed.data] : []
  })

  return {
    events,
    hasMore,
    nextCursor: hasMore && last ? encodeCursor(last.occurredAtText, last.event.id) : null
  }
}
