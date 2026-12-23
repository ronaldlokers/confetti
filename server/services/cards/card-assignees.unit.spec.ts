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
import { removeMemberAs, setMemberRoleAs } from '../projects/members'
import { ProjectForbiddenError } from '../projects/project-access'
import { createDefaultSections } from '../projects/sections'
import { ArchivedCardError } from './archive-card'
import { NotAssignableError, setCardAssignee } from './card-assignees'
import { CardNotFoundError } from './update-card'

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
