import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardAssignee } from '#server/database/schema/card-assignee'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import type { ProjectMemberRole } from '#shared/constants/project'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { addAgent, removeAgent, setAgentRole } from '../projects/agents'
import { ArchivedProjectError, setProjectArchived } from '../projects/archive-project'
import { listProjectTimeline } from '../projects/list-project-timeline'
import { removeMemberAs, setMemberRoleAs } from '../projects/members'
import { ProjectForbiddenError } from '../projects/project-access'
import { createDefaultSections } from '../projects/sections'
import { ArchivedCardError } from './archive-card'
import { listAssignable, listMentionable, NotAssignableError, setCardAssignee } from './card-assignees'
import { createCard } from './create-card'
import { getCard } from './get-card'
import { listBacklogCards } from './list-backlog-cards'
import { listBoardCards } from './list-board-cards'
import { listCardEvents } from './list-card-events'
import { listEpics } from './list-epics'
import { CardNotFoundError, updateCard } from './update-card'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

async function inRollbackTransaction(assertions: (transaction: DatabaseTransaction) => Promise<void>) {
  try {
    await database.transaction(async (transaction) => {
      await assertions(transaction)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
  throw new Error('Test transaction was not rolled back')
}

async function seed(transaction: DatabaseTransaction) {
  const ids = { ownerId: randomUUID(), memberId: randomUUID(), viewerId: randomUUID(), outsiderId: randomUUID() }
  await transaction.insert(user).values(Object.entries(ids).map(([name, id]) => ({ id, name, email: `${id}@example.com` })))
  const [own] = await transaction.insert(project).values({ ownerId: ids.ownerId, name: 'Assignees', prefix: uniquePrefix() }).returning()
  await syncProjectOwners(transaction)
  await transaction.insert(projectMember).values([
    { projectId: own!.id, userId: ids.memberId, role: 'member' as ProjectMemberRole },
    { projectId: own!.id, userId: ids.viewerId, role: 'viewer' as ProjectMemberRole }
  ])
  await createDefaultSections(transaction, own!.id)
  await transaction.insert(card).values([
    { projectId: own!.id, number: 1, rank: 1, title: 'One' },
    { projectId: own!.id, number: 2, rank: 2, title: 'Two' }
  ])
  return { ...ids, projectId: own!.id, key: `${own!.prefix}-1`, otherKey: `${own!.prefix}-2` }
}

const assign = (transaction: DatabaseTransaction, actorId: string, key: string, userId: string, assigned = true) =>
  setCardAssignee(transaction as never, actorId, key, userId, assigned)

const assigneeEvents = (transaction: DatabaseTransaction, projectId: string) =>
  transaction.select({ type: domainEvent.type, actorId: domainEvent.actorId, payload: domainEvent.payload }).from(domainEvent)
    .where(and(eq(domainEvent.projectId, projectId), eq(domainEvent.aggregateType, 'card')))

const assignedTo = async (transaction: DatabaseTransaction, projectId: string) =>
  (await transaction.select({ userId: cardAssignee.userId }).from(cardAssignee).where(eq(cardAssignee.projectId, projectId))).map(row => row.userId).sort()

test('assigns several people once each, writes one event per change', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, projectId, key } = await seed(transaction)

    expect(await assign(transaction, ownerId, key, memberId)).toEqual([memberId])
    // One transaction shares one now(), so the order of the pair is not fixed here.
    expect(await assign(transaction, ownerId, key, ownerId)).toEqual(expect.arrayContaining([memberId, ownerId]))
    expect(await assign(transaction, ownerId, key, memberId)).toHaveLength(2)
    expect(await assign(transaction, ownerId, key, memberId, false)).toEqual([ownerId])
    expect(await assign(transaction, ownerId, key, memberId, false)).toEqual([ownerId])

    const events = await assigneeEvents(transaction, projectId)
    expect(events).toHaveLength(3)
    expect(events).toEqual(expect.arrayContaining([
      { type: 'card.assignee.added', actorId: ownerId, payload: { key, userId: memberId } },
      { type: 'card.assignee.added', actorId: ownerId, payload: { key, userId: ownerId } },
      { type: 'card.assignee.removed', actorId: ownerId, payload: { key, userId: memberId } }
    ]))
  })
})

test('refuses Viewers and outsiders as assignees and Viewers and outsiders as actors', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, viewerId, outsiderId, projectId, key } = await seed(transaction)

    await expect(assign(transaction, ownerId, key, viewerId)).rejects.toBeInstanceOf(NotAssignableError)
    await expect(assign(transaction, ownerId, key, outsiderId)).rejects.toBeInstanceOf(NotAssignableError)
    await expect(assign(transaction, viewerId, key, ownerId)).rejects.toBeInstanceOf(ProjectForbiddenError)
    await expect(assign(transaction, outsiderId, key, ownerId)).rejects.toBeInstanceOf(CardNotFoundError)

    expect(await assignedTo(transaction, projectId)).toEqual([])
    expect(await assigneeEvents(transaction, projectId)).toEqual([])
  })
})

test('refuses an archived card and an archived project', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, otherKey } = await seed(transaction)
    await transaction.update(card).set({ archivedAt: new Date() }).where(and(eq(card.projectId, projectId), eq(card.number, 1)))

    await expect(assign(transaction, ownerId, key, ownerId)).rejects.toBeInstanceOf(ArchivedCardError)
    await setProjectArchived(transaction as never, ownerId, projectId, true)
    await expect(assign(transaction, ownerId, otherKey, ownerId)).rejects.toBeInstanceOf(ArchivedProjectError)
    expect(await assignedTo(transaction, projectId)).toEqual([])
  })
})

test('a person who is removed or made a Viewer comes off every card with an event each', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, projectId, key, otherKey } = await seed(transaction)
    const other = randomUUID()
    await transaction.insert(user).values({ id: other, name: 'Other', email: `${other}@example.com` })
    await transaction.insert(projectMember).values({ projectId, userId: other, role: 'member' })
    for (const userId of [memberId, other]) for (const cardKey of [key, otherKey]) await assign(transaction, ownerId, cardKey, userId)

    // Staying a Member keeps the assignments; Viewer clears them.
    await setMemberRoleAs(transaction as never, ownerId, projectId, memberId, 'owner')
    expect(await assignedTo(transaction, projectId)).toHaveLength(4)
    await setMemberRoleAs(transaction as never, ownerId, projectId, memberId, 'viewer')
    expect(await assignedTo(transaction, projectId)).toEqual([other, other].sort())
    await removeMemberAs(transaction as never, ownerId, projectId, other)
    expect(await assignedTo(transaction, projectId)).toEqual([])

    const removed = (await assigneeEvents(transaction, projectId)).filter(event => event.type === 'card.assignee.removed')
    expect(removed).toHaveLength(4)
    expect(removed.every(event => event.actorId === ownerId)).toBe(true)
    expect(removed.map(event => (event.payload as { key: string, userId: string }).userId).sort()).toEqual([memberId, memberId, other, other].sort())
  })
})

test('an agent comes off its cards when it is made a Viewer or removed', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, otherKey } = await seed(transaction)
    const added = (await addAgent(transaction as never, ownerId, projectId, { name: 'Claude', role: 'member' }))!
    const agentId = added.agent.userId

    await assign(transaction, ownerId, key, agentId)
    await setAgentRole(transaction as never, ownerId, projectId, agentId, 'viewer')
    expect(await assignedTo(transaction, projectId)).toEqual([])

    await setAgentRole(transaction as never, ownerId, projectId, agentId, 'member')
    await assign(transaction, ownerId, otherKey, agentId)
    await removeAgent(transaction as never, ownerId, projectId, agentId)
    expect(await assignedTo(transaction, projectId)).toEqual([])

    expect((await assigneeEvents(transaction, projectId)).map(event => event.type)).toEqual([
      'card.assignee.added', 'card.assignee.removed', 'card.assignee.added', 'card.assignee.removed'
    ])
  })
})

const assigneeIdsOf = async (transaction: DatabaseTransaction, key: string, actorId: string) =>
  (await getCard(transaction as never, key, actorId))?.assignees.map(person => person.id).sort()

test('update replaces the assignees: adds the new, removes the missing, one event each', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, projectId, key } = await seed(transaction)

    await updateCard(transaction as never, ownerId, key, { assigneeIds: [ownerId, memberId] })
    expect(await assigneeIdsOf(transaction, key, ownerId)).toEqual([ownerId, memberId].sort())

    await updateCard(transaction as never, memberId, key, { assigneeIds: [memberId] })
    expect(await assigneeIdsOf(transaction, key, ownerId)).toEqual([memberId])
    // Same set again, and a request without assigneeIds, change nothing.
    await updateCard(transaction as never, ownerId, key, { assigneeIds: [memberId] })
    await updateCard(transaction as never, ownerId, key, { title: 'Renamed' })
    expect(await assigneeIdsOf(transaction, key, ownerId)).toEqual([memberId])

    await updateCard(transaction as never, ownerId, key, { assigneeIds: [] })
    expect(await assigneeIdsOf(transaction, key, ownerId)).toEqual([])

    const events = (await assigneeEvents(transaction, projectId)).filter(event => event.type.startsWith('card.assignee.'))
    expect(events.map(event => `${event.type} ${event.actorId === ownerId ? 'owner' : 'member'} ${(event.payload as { userId: string }).userId === ownerId ? 'owner' : 'member'}`).sort()).toEqual([
      'card.assignee.added owner member',
      'card.assignee.added owner owner',
      'card.assignee.removed member owner',
      'card.assignee.removed owner member'
    ])
  })
})

test('the card timeline carries assignee changes with the assignee named, one moment per save', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, projectId, key } = await seed(transaction)
    const agentId = (await addAgent(transaction as never, ownerId, projectId, { name: 'Claude', role: 'member' }))!.agent.userId

    await updateCard(transaction as never, ownerId, key, { assigneeIds: [ownerId, memberId, agentId] })
    await assign(transaction, agentId, key, memberId, false)

    const events = (await listCardEvents(transaction as never, key, ownerId))!.flatMap(event =>
      event.type === 'card.assignee.added' || event.type === 'card.assignee.removed' ? [event] : [])
    const added = events.filter(event => event.type === 'card.assignee.added')
    expect(added.map(event => event.payload.assignee).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { id: agentId, name: 'Claude', agent: true },
      { id: memberId, name: 'memberId', agent: false },
      { id: ownerId, name: 'ownerId', agent: false }
    ])
    expect(new Set(added.map(event => event.occurredAt)).size).toBe(1)
    expect(events.filter(event => event.type === 'card.assignee.removed').map(event => [event.actor.agent, event.payload.assignee.id]))
      .toEqual([[true, memberId]])

    // The project overview names the same people.
    const overview = (await listProjectTimeline(transaction as never, projectId, ownerId, { limit: 100 }))!.events.flatMap(event =>
      event.type === 'card.assignee.added' || event.type === 'card.assignee.removed' ? [event] : [])
    expect(overview.map(event => [event.id, event.card?.key, event.payload.assignee]).sort())
      .toEqual(events.map(event => [event.id, key, event.payload.assignee]).sort())
  })
})

test('update with someone who cannot be assigned fails and keeps the old assignees', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, viewerId, outsiderId, projectId, key } = await seed(transaction)
    await updateCard(transaction as never, ownerId, key, { assigneeIds: [memberId] })

    for (const bad of [viewerId, outsiderId, randomUUID()]) {
      await expect(transaction.transaction(inner => updateCard(inner as never, ownerId, key, { assigneeIds: [ownerId, bad] })))
        .rejects.toBeInstanceOf(NotAssignableError)
    }
    // A Viewer cannot assign at all.
    await expect(updateCard(transaction as never, viewerId, key, { assigneeIds: [] })).rejects.toBeInstanceOf(ProjectForbiddenError)

    expect(await assigneeIdsOf(transaction, key, ownerId)).toEqual([memberId])
    expect(await assigneeEvents(transaction, projectId)).toHaveLength(1)
  })
})

test('create assigns the people with the card, or makes no card for someone who cannot be assigned', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, viewerId, projectId } = await seed(transaction)

    const created = await createCard(transaction as never, ownerId, projectId, { title: 'New', description: null, backlogSection: 'inbox', assigneeIds: [memberId, ownerId] })
    expect(await assigneeIdsOf(transaction, created.key, ownerId)).toEqual([memberId, ownerId].sort())
    expect((await assigneeEvents(transaction, projectId)).filter(event => event.type === 'card.assignee.added')).toHaveLength(2)

    await expect(transaction.transaction(inner => createCard(inner as never, ownerId, projectId, { title: 'Bad', description: null, backlogSection: 'inbox', assigneeIds: [viewerId] })))
      .rejects.toBeInstanceOf(NotAssignableError)
    expect(await transaction.select({ title: card.title }).from(card).where(eq(card.title, 'Bad'))).toEqual([])
  })
})

test('detail, backlog, board and epic lists carry the assignees with name and image, first assigned first', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, projectId, key, otherKey } = await seed(transaction)
    await transaction.update(user).set({ image: 'https://example.com/ada.png' }).where(eq(user.id, memberId))
    await transaction.update(card).set({ backlogSection: 'ready' }).where(eq(card.projectId, projectId))
    await transaction.insert(card).values({ projectId, number: 3, rank: 3, title: 'Epic', type: 'epic' })
    const epicKey = `${key.split('-')[0]}-3`
    await assign(transaction, ownerId, key, memberId)
    await assign(transaction, ownerId, key, ownerId)
    // One transaction shares one now(): back-date the member's assignment so it is the first one.
    await transaction.update(cardAssignee).set({ createdAt: new Date('2026-01-01') }).where(eq(cardAssignee.userId, memberId))
    await assign(transaction, ownerId, epicKey, ownerId)

    const expected = [{ id: memberId, name: 'memberId', image: 'https://example.com/ada.png', agent: false }, { id: ownerId, name: 'ownerId', image: null, agent: false }]
    expect((await getCard(transaction as never, key, ownerId))?.assignees).toEqual(expected)
    expect((await getCard(transaction as never, otherKey, ownerId))?.assignees).toEqual([])
    expect((await listBacklogCards(transaction as never, projectId, ownerId))?.map(item => [item.key, item.assignees.length])).toEqual([[key, 2], [otherKey, 0]])
    expect((await listBoardCards(transaction as never, projectId, ownerId))?.find(item => item.key === key)?.assignees).toEqual(expected)
    expect((await listEpics(transaction as never, projectId, ownerId))?.[0]?.assignees.map(person => person.id)).toEqual([ownerId])
  })
})

test('lists who can be assigned: Owners then Members by name, agents flagged, no Viewers or outsiders', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, projectId, key, viewerId, outsiderId } = await seed(transaction)
    const { agent } = (await addAgent(transaction as never, ownerId, projectId, { name: 'Claude', role: 'member' }))!
    // A Viewer agent is left out too.
    await addAgent(transaction as never, ownerId, projectId, { name: 'Reader', role: 'viewer' })

    expect(await listAssignable(transaction as never, memberId, projectId)).toEqual([
      { id: ownerId, name: 'ownerId', image: null, role: 'owner', agent: false },
      { id: agent.userId, name: 'Claude', image: null, role: 'member', agent: true },
      { id: memberId, name: 'memberId', image: null, role: 'member', agent: false }
    ])
    // The agent flag also shows on the assignees of a card.
    await assign(transaction, ownerId, key, agent.userId)
    expect((await getCard(transaction as never, key, ownerId))?.assignees).toMatchObject([{ id: agent.userId, agent: true }])

    await expect(listAssignable(transaction as never, viewerId, projectId)).rejects.toBeInstanceOf(ProjectForbiddenError)
    expect(await listAssignable(transaction as never, outsiderId, projectId)).toBeUndefined()
  })
})

test('lists who can be mentioned: everyone in the project, people before agents, for any role', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, projectId, viewerId, outsiderId } = await seed(transaction)
    const { agent } = (await addAgent(transaction as never, ownerId, projectId, { name: 'Claude', role: 'member' }))!

    expect(await listMentionable(transaction as never, viewerId, projectId)).toEqual([
      { id: ownerId, name: 'ownerId', image: null, role: 'owner', agent: false, you: false },
      { id: memberId, name: 'memberId', image: null, role: 'member', agent: false, you: false },
      { id: viewerId, name: 'viewerId', image: null, role: 'viewer', agent: false, you: true },
      { id: agent.userId, name: 'Claude', image: null, role: 'member', agent: true, you: false }
    ])
    expect(await listMentionable(transaction as never, outsiderId, projectId)).toBeUndefined()
  })
})
