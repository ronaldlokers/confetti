import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardAssignee } from '#server/database/schema/card-assignee'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import { requireProjectRole } from '#server/services/projects/project-access'
import { roleAllows } from '#shared/constants/project'
import type { cardAssigneeSchema } from '#shared/contracts/card'
import { cardKeySchema } from '#shared/contracts/card'
import { cardAssigneeAddedEventSchema, cardAssigneeRemovedEventSchema } from '#shared/events/card'
import { assertNotArchived } from './archive-card'
import { notifyCardChange } from './notify'
import { CardNotFoundError } from './update-card'

type Transaction = Parameters<Parameters<Pick<Database, 'transaction'>['transaction']>[0]>[0]

export class NotAssignableError extends Error {
  constructor() {
    super('Only Owners and Members of the project can be assigned')
    this.name = 'NotAssignableError'
  }
}

const assigneeEvent = (added: boolean, actorId: string, projectId: string, cardId: string, key: string, userId: string, occurredAt = new Date()) =>
  (added ? cardAssigneeAddedEventSchema : cardAssigneeRemovedEventSchema).parse({
    id: randomUUID(),
    type: added ? 'card.assignee.added' : 'card.assignee.removed',
    version: 1,
    actorId,
    projectId,
    aggregateType: 'card',
    aggregateId: cardId,
    payload: { key, userId },
    occurredAt
  })

type CardAssignee = z.output<typeof cardAssigneeSchema>

type OwnedCard = { id: string, projectId: string, key: string }

// Adds or removes one assignee of a card the caller has locked. Writes and returns the event when something changed.
async function applyAssignee(transaction: Transaction, actorId: string, owned: OwnedCard, userId: string, assigned: boolean, occurredAt?: Date) {
  let changed
  // A share lock keeps the person from being demoted or removed until this change is done. Removing takes it too, in the
  // same order as unassignPerson, so the two cannot deadlock when the notification needs the membership.
  const [member] = await transaction.select({ role: projectMember.role }).from(projectMember)
    .where(and(eq(projectMember.projectId, owned.projectId), eq(projectMember.userId, userId)))
    .for('share')
  if (assigned) {
    if (!member || !roleAllows(member.role, 'member')) throw new NotAssignableError()
    changed = await transaction.insert(cardAssignee).values({ projectId: owned.projectId, cardId: owned.id, userId })
      .onConflictDoNothing().returning({ userId: cardAssignee.userId })
  } else {
    changed = await transaction.delete(cardAssignee)
      .where(and(eq(cardAssignee.cardId, owned.id), eq(cardAssignee.userId, userId)))
      .returning({ userId: cardAssignee.userId })
  }
  if (changed.length === 0) return []
  const event = assigneeEvent(assigned, actorId, owned.projectId, owned.id, owned.key, userId, occurredAt)
  await transaction.insert(domainEvent).values(event)
  return [event]
}

/**
 * Makes `userIds` the card's assignees: takes off who is missing, adds who is new, one event each. Returns the
 * events, for the caller to pass to notifyCardChange with the rest of its change. The caller has locked the card and
 * checked the actor's role and that the card and project are not archived. Throws NotAssignableError
 * (before anything is kept, as the caller's transaction rolls back) for a person who is not an Owner or Member.
 */
export async function replaceCardAssignees(transaction: Transaction, actorId: string, owned: OwnedCard, userIds: string[]) {
  const current = (await transaction.select({ userId: cardAssignee.userId }).from(cardAssignee)
    .where(eq(cardAssignee.cardId, owned.id))).map(row => row.userId)
  // One moment for the whole change, so the timeline shows it as one line per direction.
  const occurredAt = new Date()
  const events = []
  for (const userId of current.filter(id => !userIds.includes(id))) events.push(...await applyAssignee(transaction, actorId, owned, userId, false, occurredAt))
  for (const userId of userIds.filter(id => !current.includes(id))) events.push(...await applyAssignee(transaction, actorId, owned, userId, true, occurredAt))
  return events
}

/** The assignees (id, name, image, agent) of each of the cards, first assigned first. One query for any number of cards. */
export async function listCardAssignees(database: Pick<Database, 'select'>, cardIds: string[]) {
  const assignees = new Map<string, CardAssignee[]>()
  if (cardIds.length === 0) return assignees
  const rows = await database.select({ cardId: cardAssignee.cardId, id: user.id, name: user.name, image: user.image, agent: sql<boolean>`${projectAgent.userId} is not null` })
    .from(cardAssignee)
    .innerJoin(user, eq(user.id, cardAssignee.userId))
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
    .where(inArray(cardAssignee.cardId, cardIds))
    .orderBy(cardAssignee.createdAt, cardAssignee.userId)
  for (const { cardId, ...person } of rows) assignees.set(cardId, [...assignees.get(cardId) ?? [], person])
  return assignees
}

/**
 * Adds (assigned true) or removes one assignee of a card, writing card.assignee.added or card.assignee.removed in the
 * same transaction. Adding an assignee or removing a missing one changes nothing and writes no event. Returns the
 * card's assignees (user ids, first assigned first).
 * Throws CardNotFoundError for a card in a project the actor is not in, ProjectForbiddenError below the Member role, and
 * NotAssignableError when adding someone who is not an Owner or Member of the project (a Viewer, or an outsider).
 * Removing needs no such check, so an assignment left behind can always be cleared.
 */
export async function setCardAssignee(database: Pick<Database, 'transaction'>, actorId: string, key: string, userId: string, assigned: boolean) {
  if (!cardKeySchema.safeParse(key).success) throw new CardNotFoundError()
  const separator = key.lastIndexOf('-')
  const prefix = key.slice(0, separator)
  const number = Number(key.slice(separator + 1))

  return database.transaction(async (transaction) => {
    const access = await requireProjectRole(transaction, actorId, { prefix }, 'member')
    if (!access) throw new CardNotFoundError()
    const [owned] = await transaction.select({ id: card.id, projectId: card.projectId, archivedAt: card.archivedAt }).from(card)
      .where(and(eq(card.projectId, access.id), eq(card.number, number)))
      .limit(1)
      .for('update', { of: card })
    if (!owned) throw new CardNotFoundError()
    assertNotArchived(owned)
    await assertProjectNotArchived(transaction, owned.projectId)

    await notifyCardChange(transaction, owned.id, await applyAssignee(transaction, actorId, { ...owned, key }, userId, assigned))

    const rows = await transaction.select({ userId: cardAssignee.userId }).from(cardAssignee)
      .where(eq(cardAssignee.cardId, owned.id))
      .orderBy(cardAssignee.createdAt, cardAssignee.userId)
    return rows.map(row => row.userId)
  })
}

/**
 * Takes a person off every card of the project, with a card.assignee.removed event each. The services call it before a
 * person leaves the project or drops to Viewer; `actorId` is who made the change. It notifies nobody. The person's
 * membership row is locked first, so an assignment being made at this moment finishes before it and is cleared too.
 */
export async function unassignPerson(transaction: Transaction, actorId: string, projectId: string, userId: string) {
  await transaction.select({ userId: projectMember.userId }).from(projectMember)
    .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId)))
    .for('update')
  const rows = await transaction.select({ cardId: card.id, number: card.number, prefix: project.prefix }).from(cardAssignee)
    .innerJoin(card, eq(card.id, cardAssignee.cardId))
    .innerJoin(project, eq(project.id, card.projectId))
    .where(and(eq(cardAssignee.projectId, projectId), eq(cardAssignee.userId, userId)))
  if (rows.length === 0) return
  await transaction.delete(cardAssignee).where(and(eq(cardAssignee.projectId, projectId), eq(cardAssignee.userId, userId)))
  await transaction.insert(domainEvent).values(rows.map(row =>
    assigneeEvent(false, actorId, projectId, row.cardId, `${row.prefix}-${row.number}`, userId)))
}

/**
 * The people and agents the actor can assign in a project: its Owners and Members, Owners first, then by name.
 * Undefined when the actor is not in the project; ProjectForbiddenError below the Member role, who cannot assign.
 */
export async function listAssignable(database: Pick<Database, 'select'>, actorId: string, projectId: string) {
  if (!await requireProjectRole(database, actorId, { id: projectId }, 'member')) return undefined
  const rows = await selectPeople(database, projectId)
  return rows.filter(row => roleAllows(row.role, 'member')).map(row => ({ ...row, role: row.role as 'owner' | 'member' }))
}

/** Everyone in the project, for mentions: people first, then agents. Any role may ask. Undefined for people outside the project. */
export async function listMentionable(database: Pick<Database, 'select'>, actorId: string, projectId: string) {
  if (!await requireProjectRole(database, actorId, { id: projectId }, 'viewer')) return undefined
  const rows = (await selectPeople(database, projectId)).map(row => ({ ...row, you: row.id === actorId }))
  return [...rows.filter(row => !row.agent), ...rows.filter(row => row.agent)]
}

/** Everyone in the project, Owners first, then by name. */
function selectPeople(database: Pick<Database, 'select'>, projectId: string) {
  return database.select({ id: user.id, name: user.name, image: user.image, role: projectMember.role, agent: sql<boolean>`${projectAgent.userId} is not null` })
    .from(projectMember)
    .innerJoin(user, eq(user.id, projectMember.userId))
    .leftJoin(projectAgent, eq(projectAgent.userId, user.id))
    .where(eq(projectMember.projectId, projectId))
    .orderBy(asc(sql`${projectMember.role} <> 'owner'`), asc(sql`lower(${user.name})`), asc(user.id))
}
