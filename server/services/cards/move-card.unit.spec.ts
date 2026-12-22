import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { asc, eq, sql } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { createDefaultSections, SectionNotFoundError } from '#server/services/projects/sections'
import { project } from '#server/database/schema/project'
import { projectStatus } from '#server/database/schema/project-status'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { insertSectionAt } from '~~/test/helpers/sections'
import {
  CardNotFoundError,
  CardPositionTargetNotFoundError,
  moveCard
} from './move-card'
import { statusIdOf } from '~~/test/helpers/status'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

async function inRollbackTransaction(
  assertions: (transaction: DatabaseTransaction) => Promise<void>
) {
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

async function createProjectCards(transaction: DatabaseTransaction) {
  const ownerId = randomUUID()
  const otherOwnerId = randomUUID()

  await transaction.insert(user).values([
    { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
    { id: otherOwnerId, name: 'Other owner', email: `${otherOwnerId}@example.com` }
  ])
  const [createdProject] = await transaction
    .insert(project)
    .values({ ownerId, name: 'Confetti', prefix: 'CF' })
    .returning({ id: project.id })
  await syncProjectOwners(transaction)

  if (!createdProject) {
    throw new Error('Project was not returned after creation')
  }

  await createDefaultSections(transaction, createdProject.id)
  const createdCards = await transaction
    .insert(card)
    .values([
      { projectId: createdProject.id, number: 1, rank: 1, title: 'Ready', backlogSection: 'ready' },
      { projectId: createdProject.id, number: 2, rank: 2, title: 'Done', statusId: await statusIdOf(transaction, createdProject.id, 'done') },
      { projectId: createdProject.id, number: 3, rank: 3, title: 'Refined first', backlogSection: 'refined' },
      { projectId: createdProject.id, number: 4, rank: 4, title: 'Refined second', backlogSection: 'refined' },
      { projectId: createdProject.id, number: 5, rank: 5, title: 'Inbox' }
    ])
    .returning()

  return { ownerId, otherOwnerId, projectId: createdProject.id, createdCards }
}

test('moves a card to an exact section position and stores one event', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, createdCards } = await createProjectCards(transaction)
    const doneUpdatedAt = createdCards[1]?.updatedAt
    const moved = await moveCard(transaction, ownerId, 'CF-5', {
      backlogSection: 'refined',
      beforeCardKey: 'CF-3'
    })
    const ordered = await transaction
      .select({ number: card.number, rank: card.rank, section: card.backlogSection, updatedAt: card.updatedAt })
      .from(card)
      .where(eq(card.projectId, projectId))
      .orderBy(asc(card.rank))
    const events = await transaction
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.projectId, projectId))

    expect(ordered.map(({ number, rank, section }) => ({ number, rank, section }))).toEqual([
      { number: 1, rank: 1, section: 'ready' },
      { number: 2, rank: 2, section: 'inbox' },
      { number: 5, rank: 3, section: 'refined' },
      { number: 3, rank: 4, section: 'refined' },
      { number: 4, rank: 5, section: 'refined' }
    ])
    expect(ordered[1]?.updatedAt).toEqual(doneUpdatedAt)
    expect(moved).toMatchObject({ key: 'CF-5', backlogSection: 'refined', rank: 3 })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'card.moved',
      actorId: ownerId,
      projectId,
      aggregateId: moved.id,
      payload: {
        key: 'CF-5',
        previousBacklogSection: 'inbox',
        backlogSection: 'refined',
        previousRank: 5,
        rank: 3
      }
    })
  })
})

test('moves a card to the bottom of a section', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await createProjectCards(transaction)

    await moveCard(transaction, ownerId, 'CF-1', {
      backlogSection: 'refined',
      beforeCardKey: null
    })

    const refined = await transaction
      .select({ number: card.number })
      .from(card)
      .where(eq(card.projectId, projectId))
      .orderBy(asc(card.rank))

    expect(refined.map(item => item.number)).toEqual([2, 3, 4, 1, 5])
  })
})

test('changes status in the same transaction as a board move', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await createProjectCards(transaction)

    const moved = await moveCard(transaction, ownerId, 'CF-1', {
      backlogSection: 'ready',
      beforeCardKey: null,
      status: 'done'
    })
    const events = await transaction
      .select({ type: domainEvent.type, payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.projectId, projectId))

    expect(moved.status).toBe('done')
    expect(events.map(event => event.type)).toEqual(['card.moved', 'card.updated'])
    expect(events.find(event => event.type === 'card.updated')?.payload).toEqual({
      key: 'CF-1',
      previous: { status: 'todo', statusId: await statusIdOf(transaction, projectId, 'todo'), statusName: 'To Do' },
      changes: { status: 'done', statusId: await statusIdOf(transaction, projectId, 'done'), statusName: 'Done' }
    })
  })
})

test('moves a card to a status by its id, even when the category has several', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await createProjectCards(transaction)
    const [shipped] = await transaction.insert(projectStatus)
      .values({ projectId, name: 'Shipped', category: 'done', position: 99 }).returning()

    const moved = await moveCard(transaction, ownerId, 'CF-1', {
      backlogSection: 'ready',
      beforeCardKey: null,
      status: shipped!.id
    })

    expect(moved).toMatchObject({ status: 'done', statusId: shipped!.id, statusName: 'Shipped' })
  })
})

test('does not expose another owner card or accept an invalid target', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherOwnerId } = await createProjectCards(transaction)

    await expect(moveCard(transaction, otherOwnerId, 'CF-1', {
      backlogSection: 'ready',
      beforeCardKey: null
    })).rejects.toBeInstanceOf(CardNotFoundError)
    await expect(moveCard(transaction, ownerId, 'CF-1', {
      backlogSection: 'ready',
      beforeCardKey: 'CF-99'
    })).rejects.toBeInstanceOf(CardPositionTargetNotFoundError)
  })
})

test('does not emit a move event when a card stays in place despite rank gaps', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, createdCards } = await createProjectCards(transaction)
    await transaction.delete(card).where(eq(card.id, createdCards[4]!.id))
    await transaction.update(card).set({ rank: 6 }).where(eq(card.id, createdCards[3]!.id))

    await moveCard(transaction, ownerId, 'CF-3', { backlogSection: 'refined', beforeCardKey: 'CF-4' })
    expect(await transaction.select().from(domainEvent).where(eq(domainEvent.projectId, projectId))).toEqual([])
  })
})

test('records distinct ranks for a reorder across a gap', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, createdCards } = await createProjectCards(transaction)
    await transaction.delete(card).where(eq(card.id, createdCards[1]!.id))
    await transaction.update(card).set({ backlogSection: 'refined' }).where(eq(card.id, createdCards[4]!.id))

    await moveCard(transaction, ownerId, 'CF-3', { backlogSection: 'refined', beforeCardKey: 'CF-5' })

    expect(await transaction.select({ number: card.number, rank: card.rank }).from(card)
      .where(eq(card.projectId, projectId)).orderBy(asc(card.rank))).toEqual([
      { number: 1, rank: 1 }, { number: 4, rank: 3 }, { number: 3, rank: 4 }, { number: 5, rank: 5 }
    ])
    expect(await transaction.select().from(domainEvent).where(eq(domainEvent.projectId, projectId))).toMatchObject([
      { type: 'card.moved', payload: { previousRank: 3, rank: 4 } }
    ])
  })
})

test('rolls back the move when its event cannot be stored', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await createProjectCards(transaction)
    await transaction.execute(sql`
      alter table ${domainEvent}
      add constraint domain_event_reject_rolled_back_move
      check (${domainEvent.type} <> 'card.moved')
    `)

    await expect(moveCard(transaction, ownerId, 'CF-5', {
      backlogSection: 'refined',
      beforeCardKey: 'CF-3'
    })).rejects.toThrow()

    const unchanged = await transaction
      .select({ number: card.number, rank: card.rank, section: card.backlogSection })
      .from(card)
      .where(eq(card.projectId, projectId))
      .orderBy(asc(card.rank))

    expect(unchanged).toEqual([
      { number: 1, rank: 1, section: 'ready' },
      { number: 2, rank: 2, section: 'inbox' },
      { number: 3, rank: 3, section: 'refined' },
      { number: 4, rank: 4, section: 'refined' },
      { number: 5, rank: 5, section: 'inbox' }
    ])
  })
})

test('moves a card into a section that was added to the project and rejects one that was not', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await createProjectCards(transaction)
    const sprint = await insertSectionAt(transaction, projectId, 'Sprint 13', 1)
    const [otherProject] = await transaction
      .insert(project)
      .values({ ownerId, name: 'Other', prefix: 'OT' })
      .returning({ id: project.id })
    await syncProjectOwners(transaction)
    const foreignKey = await insertSectionAt(transaction, otherProject!.id, 'Foreign', 0)

    const moved = await moveCard(transaction, ownerId, 'CF-1', { backlogSection: sprint, beforeCardKey: null })

    expect(moved.backlogSection).toBe(sprint)
    for (const backlogSection of [randomUUID(), foreignKey]) {
      await expect(moveCard(transaction, ownerId, 'CF-1', { backlogSection, beforeCardKey: null }))
        .rejects.toBeInstanceOf(SectionNotFoundError)
    }
    expect((await transaction.select({ section: card.backlogSection }).from(card).where(eq(card.projectId, projectId)).orderBy(asc(card.number)))[0]?.section)
      .toBe(sprint)
  })
})
