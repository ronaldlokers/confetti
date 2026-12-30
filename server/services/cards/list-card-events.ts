import { and, desc, eq, inArray, or, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { customField, customFieldOption } from '#server/database/schema/custom-field'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { isProjectMember } from '#server/services/projects/project-access'
import { readableLinkEvents } from './card-links'
import { cardTimelineEventSchema, type CardTimelineResponse } from '#shared/contracts/card-timeline'

// Stored payloads are schema-checked when written; fieldId is a uuid.
type CustomFieldPayload = Record<string, unknown>

/**
 * Adds the field's current name, type and archived state to custom field events, and the current names of the
 * options their values point at. A deleted option has no name; a field that no longer exists leaves the event as it is.
 */
async function customFieldDescriber(database: Pick<Database, 'select'>, projectId: string, payloads: CustomFieldPayload[]) {
  const fieldIds = [...new Set(payloads.map(payload => String(payload.fieldId)))]
  if (!fieldIds.length) return (payload: CustomFieldPayload) => payload
  const fields = new Map((await database
    .select({ id: customField.id, name: customField.name, type: customField.type, currency: customField.currency, rangeOf: customField.rangeOf, archived: sql<boolean>`${customField.archivedAt} is not null` })
    .from(customField)
    .where(and(eq(customField.projectId, projectId), inArray(customField.id, fieldIds)))
  ).map(({ id, ...field }) => [id, field]))
  const options = new Map((await database
    .select({ id: customFieldOption.id, name: customFieldOption.name })
    .from(customFieldOption)
    .where(inArray(customFieldOption.fieldId, fieldIds))
  ).map(option => [option.id, option.name]))

  return (payload: CustomFieldPayload) => {
    const field = fields.get(String(payload.fieldId))
    if (!field) return payload
    const named = field.type === 'single_select'
      ? [payload.previous, payload.value].flatMap(id => typeof id === 'string' && options.has(id) ? [[id, options.get(id)!]] : [])
      : []
    return { ...payload, field, options: Object.fromEntries(named) }
  }
}

/** Adds the assignee's current name and agent flag to assignee events. An event about a user that no longer exists is left out, as events by one are. */
export async function assigneeDescriber(database: Pick<Database, 'select'>, payloads: Record<string, unknown>[]) {
  const userIds = [...new Set(payloads.map(payload => String(payload.userId)))]
  if (!userIds.length) return (payload: Record<string, unknown>) => payload
  const people = new Map((await database
    .select({ id: user.id, name: user.name, agent: sql<boolean>`${projectAgent.userId} is not null` })
    .from(user)
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
    .where(inArray(user.id, userIds))
  ).map(person => [person.id, person]))
  return (payload: Record<string, unknown>) => ({ ...payload, assignee: people.get(String(payload.userId)) })
}

export const isAssigneeEvent = (type: string) => type === 'card.assignee.added' || type === 'card.assignee.removed'

export async function listCardEvents(database: Pick<Database, 'select'>, key: string, ownerId: string, readablePrefixes?: string[]): Promise<CardTimelineResponse | undefined> {
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  const rows = await database
    .select({
      cardId: card.id,
      projectId: card.projectId,
      event: {
        id: domainEvent.id,
        aggregateId: domainEvent.aggregateId,
        type: domainEvent.type,
        version: domainEvent.version,
        payload: domainEvent.payload,
        occurredAt: domainEvent.occurredAt
      },
      actor: { id: user.id, name: user.name, agent: sql<boolean>`${projectAgent.userId} is not null`, app: sql<boolean>`${user.connectorId} is not null` }
    })
    .from(card)
    .innerJoin(project, eq(card.projectId, project.id))
    .leftJoin(domainEvent, and(
      eq(domainEvent.projectId, card.projectId),
      eq(domainEvent.aggregateType, 'card'),
      readableLinkEvents(ownerId, readablePrefixes),
      or(
        eq(domainEvent.aggregateId, sql`${card.id}::text`),
        and(eq(card.type, 'issue'), sql`${domainEvent.payload}->>'parentCardId' = ${card.id}::text`)
      )
    ))
    .leftJoin(user, eq(domainEvent.actorId, user.id))
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
    .where(and(isProjectMember(ownerId), eq(project.prefix, prefix), eq(card.number, number)))
    .orderBy(desc(domainEvent.occurredAt), desc(domainEvent.id))

  if (!rows.length) return undefined
  const describe = await customFieldDescriber(database, rows[0]!.projectId, rows.flatMap(({ event }) => event?.type === 'card.custom_field.changed' ? [event.payload] : []))
  const describeAssignee = await assigneeDescriber(database, rows.flatMap(({ event }) => event && isAssigneeEvent(event.type) ? [event.payload] : []))

  return rows.flatMap(({ cardId, event, actor }) => {
    if (!event || !actor) return []
    const described = event.type === 'card.custom_field.changed'
      ? describe(event.payload)
      : isAssigneeEvent(event.type) ? describeAssignee(event.payload) : event.payload
    const parsed = cardTimelineEventSchema.safeParse({ ...event, payload: described, actor, occurredAt: event.occurredAt.toISOString() })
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
