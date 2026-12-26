import { and, eq, inArray, ne, or, sql } from 'drizzle-orm'
import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardLink } from '#server/database/schema/card-link'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { isProjectMember, requireProjectRole } from '#server/services/projects/project-access'
import type { ProjectMemberRole } from '#shared/constants/project'
import type { CardLink, CreateLink } from '#shared/contracts/card'
import { cardCategory, cardStatusName } from './card-status'

/** The card's blockers; only those in projects the actor is a member of. */
export const blockersFor = (actorId: string) => sql<{ key: string, active: boolean }[]>`coalesce((
  select json_agg(json_build_object('key', p.prefix || '-' || b.number,
    'active', (select ps.category from project_status ps where ps.id = b.status_id) <> 'done' and b.archived_at is null) order by b.number)
  from card_link l join card b on b.id = l.source join project p on p.id = b.project_id
  where l.target = card.id and l.kind = 'blocks'
    and exists (select 1 from project_member pm where pm.project_id = b.project_id and pm.user_id = ${actorId})
), '[]'::json)`

/** For an API token, drop blockers from projects it cannot read; `prefixes` undefined (a session) keeps all. */
export function visibleBlockers<T extends { blockers: { key: string }[] }>(item: T, prefixes?: string[]): T {
  if (!prefixes) return item
  return { ...item, blockers: item.blockers.filter(blocker => prefixes.includes(blocker.key.slice(0, blocker.key.lastIndexOf('-')))) }
}

/** Condition that drops link events whose other card is in a project the actor is not a member of or the token cannot read. */
export function readableLinkEvents(actorId: string, prefixes?: string[]) {
  const otherPrefix = sql`regexp_replace(${domainEvent.payload}->>'otherKey', '-[0-9]+$', '')`
  const member = sql`not (${domainEvent.type} = 'card.link.changed' and not exists (
    select 1 from project p join project_member pm on pm.project_id = p.id
    where p.prefix = ${otherPrefix} and pm.user_id = ${actorId}))`
  if (!prefixes) return member
  return sql`${member} and not (${domainEvent.type} = 'card.link.changed'
    and ${otherPrefix} <> all(array[${sql.join(prefixes.map(prefix => sql`${prefix}`), sql`, `)}]::text[]))`
}

const blocked = sql<boolean>`exists (
  select 1 from card_link l join card b on b.id = l.source
  where l.target = card.id and l.kind = 'blocks' and (select ps.category from project_status ps where ps.id = b.status_id) <> 'done' and b.archived_at is null
)`

export class LinkError extends Error {
  constructor(public status: 404 | 409 | 422, message: string) {
    super(message)
  }
}

export async function assertUnblocked(db: Query, current: { id: string, status: string }, status?: string) {
  if (!status || status === 'todo' || status === current.status) return
  const [result] = await db.select({ blocked }).from(card).where(eq(card.id, current.id))
  if (result?.blocked) {
    throw new LinkError(409, 'Resolve unfinished blockers before changing status')
  }
}

type Query = Pick<Database, 'select'>
/** An API token's projects; a session leaves both open. A link's other end must be readable to show and writable to change. */
export type LinkScope = { read?: string[], write?: string[] }

async function endpoint(db: Query, actorId: string, key: string, minimum: ProjectMemberRole = 'viewer') {
  const prefix = key.split('-')[0]!
  if (!await requireProjectRole(db, actorId, { prefix }, minimum)) throw new LinkError(404, 'Card not found')
  const [found] = await db.select({
    id: card.id, title: card.title, projectId: project.id, projectName: project.name,
    archivedAt: card.archivedAt
  }).from(card).innerJoin(project, eq(project.id, card.projectId))
    .where(and(eq(project.prefix, prefix),
      eq(card.number, Number(key.split('-')[1])), ne(card.type, 'epic')))
  if (!found) throw new LinkError(404, 'Card not found')
  return { ...found, key }
}

const reverse = {
  blocks: 'blocked_by', blocked_by: 'blocks',
  duplicates: 'duplicated_by', duplicated_by: 'duplicates',
  relates_to: 'relates_to'
} as const

async function linksFor(db: Query, actorId: string, current: Awaited<ReturnType<typeof endpoint>>, scope: LinkScope = {}): Promise<CardLink[]> {
  const rows = await db.select({
    id: cardLink.id, source: cardLink.source, kind: cardLink.kind, key: sql<string>`${project.prefix} || '-' || ${card.number}`,
    projectId: card.projectId, projectName: project.name,
    type: card.type, title: card.title, status: cardCategory, statusName: cardStatusName, archivedAt: card.archivedAt
  }).from(cardLink).innerJoin(card, or(
    and(eq(cardLink.source, current.id), eq(cardLink.target, card.id)),
    and(eq(cardLink.target, current.id), eq(cardLink.source, card.id))
  )).innerJoin(project, eq(project.id, card.projectId))
    .where(and(isProjectMember(actorId), scope.read && inArray(card.projectId, scope.read)))
    .orderBy(sql`${card.projectId} <> ${current.projectId}`, project.prefix, card.number, cardLink.kind)
  return rows.map(({ source, kind, archivedAt, projectId, projectName, ...row }) => ({
    ...row, archived: !!archivedAt,
    ...(projectId !== current.projectId && { project: projectName }),
    relationship: source === current.id ? kind : reverse[kind]
  }))
}

export async function listLinks(db: Query, actorId: string, key: string, scope?: LinkScope) {
  return linksFor(db, actorId, await endpoint(db, actorId, key), scope)
}

export async function changeLink(db: Pick<Database, 'transaction'>, actorId: string, key: string, input: CreateLink | { remove: string }, scope: LinkScope = {}) {
  return db.transaction(async (tx) => {
    const { projectId } = await endpoint(tx, actorId, key, 'member')
    const peer = 'remove' in input
      ? (await linksFor(tx, actorId, await endpoint(tx, actorId, key, 'member'), scope)).find(item => item.id === input.remove)?.key
      : input.target
    const peerProjectId = peer ? (await endpoint(tx, actorId, peer, 'member').catch(() => null))?.projectId : undefined
    // Cycles can run through any of the owner's projects, so blocking-graph changes take one lock per owner first.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'card-links:' + actorId}))`)
    // Then both project locks, in id order so two links between the same projects cannot deadlock. The target's lock
    // serialises a new blocker with that card's status changes.
    for (const id of [...new Set([projectId, peerProjectId ?? projectId])].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`)
    }
    await assertProjectNotArchived(tx, projectId)
    const current = await endpoint(tx, actorId, key, 'member')
    if (current.archivedAt) throw new LinkError(409, 'Card is archived')
    let other
    let relationship: CardLink['relationship']
    let inverse: CardLink['relationship']
    let id: string
    if ('remove' in input) {
      const link = (await linksFor(tx, actorId, current, scope)).find(item => item.id === input.remove)
      if (!link) throw new LinkError(404, 'Link not found')
      other = await endpoint(tx, actorId, link.key, 'member')
      if (scope.write && !scope.write.includes(other.projectId)) throw new LinkError(404, 'Link not found')
      id = link.id
      relationship = link.relationship
      inverse = reverse[relationship]
      await tx.delete(cardLink).where(eq(cardLink.id, id))
    } else {
      other = await endpoint(tx, actorId, input.target, 'member')
      if (scope.write && !scope.write.includes(other.projectId)) throw new LinkError(404, 'Card not found')
      if (other.id === current.id) throw new LinkError(422, 'Cannot link a card to itself')
      if (other.archivedAt) throw new LinkError(409, 'Card is archived')
      await assertProjectNotArchived(tx, other.projectId)
      relationship = input.kind
      inverse = reverse[input.kind]
      if (input.kind === 'blocks') {
        // Include archived cards so restoring one can never introduce a cycle.
        const cycle = await tx.execute(sql`
          with recursive reachable(id) as (
            select ${other.id}::uuid union
            select l.target from card_link l join reachable r on l.source = r.id where l.kind = 'blocks'
          ) select 1 from reachable where id = ${current.id}::uuid limit 1`)
        if (cycle.rows.length) throw new LinkError(409, 'This link would create a blocking cycle')
      }
      const swap = input.kind === 'relates_to' && current.id > other.id
      const [created] = await tx.insert(cardLink).values({
        kind: input.kind, source: swap ? other.id : current.id, target: swap ? current.id : other.id
      }).onConflictDoNothing().returning()
      if (!created) throw new LinkError(409, 'Already linked')
      id = created.id
    }
    const event = (from: typeof current, to: typeof current, relation: CardLink['relationship']) => ({
      actorId, projectId: from.projectId, aggregateId: from.id, aggregateType: 'card', version: 1,
      type: 'card.link.changed',
      payload: { key: from.key, otherKey: to.key, title: to.title, relationship: relation, removed: 'remove' in input }
    })
    await tx.insert(domainEvent).values([event(current, other, relationship), event(other, current, inverse)])
    return { id }
  })
}
