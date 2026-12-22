import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { asc, eq, sql } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardCategory } from '#server/services/cards/card-status'
import { domainEvent } from '#server/database/schema/domain-event'
import { createDefaultSections, SectionNotFoundError } from '#server/services/projects/sections'
import { project } from '#server/database/schema/project'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { insertSectionAt } from '~~/test/helpers/sections'
import {
  BacklogCardsConflictError,
  BacklogCardsNotFoundError,
  moveBacklogCards
} from './move-backlog-cards'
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

async function createBacklog(transaction: DatabaseTransaction, prefix = 'CF') {
  const ownerId = randomUUID()
  const otherOwnerId = randomUUID()

  await transaction.insert(user).values([
    { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
    { id: otherOwnerId, name: 'Other owner', email: `${otherOwnerId}@example.com` }
  ])
  const [createdProject] = await transaction
    .insert(project)
    .values({ ownerId, name: 'Confetti', prefix })
    .returning({ id: project.id })
  await syncProjectOwners(transaction)

  if (!createdProject) throw new Error('Project was not returned after creation')
  await createDefaultSections(transaction, createdProject.id)

  const createdCards = await transaction
    .insert(card)
    .values([
      { projectId: createdProject.id, number: 1, rank: 1, title: 'Ready first', backlogSection: 'ready' },
      { projectId: createdProject.id, number: 2, rank: 2, title: 'Ready second', backlogSection: 'ready' },
      { projectId: createdProject.id, number: 3, rank: 3, title: 'Done', statusId: await statusIdOf(transaction, createdProject.id, 'done') },
      { projectId: createdProject.id, number: 4, rank: 4, title: 'Refined first', backlogSection: 'refined' },
      { projectId: createdProject.id, number: 5, rank: 5, title: 'Refined second', backlogSection: 'refined' },
      { projectId: createdProject.id, number: 6, rank: 6, title: 'Inbox first' },
      { projectId: createdProject.id, number: 7, rank: 7, title: 'Inbox second' }
    ])
    .returning()

  return { ownerId, otherOwnerId, projectId: createdProject.id, createdCards }
}

async function orderedCards(transaction: DatabaseTransaction, projectId: string) {
  return transaction
    .select({
      number: card.number,
      rank: card.rank,
      section: card.backlogSection,
      status: cardCategory,
      updatedAt: card.updatedAt
    })
    .from(card)
    .where(eq(card.projectId, projectId))
    .orderBy(asc(card.rank))
}

test('moves the exact top cards into the section above and stores an event per card', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, createdCards } = await createBacklog(transaction)
    const doneUpdatedAt = createdCards[2]?.updatedAt
    const moved = await moveBacklogCards(transaction, ownerId, projectId, {
      fromSection: 'refined',
      toSection: 'ready',
      cardKeys: ['CF-4', 'CF-5']
    })
    const ordered = await orderedCards(transaction, projectId)
    const events = await transaction
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.projectId, projectId))
      .orderBy(asc(domainEvent.occurredAt))

    expect(ordered.map(({ number, rank, section }) => ({ number, rank, section }))).toEqual([
      { number: 1, rank: 1, section: 'ready' },
      { number: 2, rank: 2, section: 'ready' },
      { number: 4, rank: 3, section: 'ready' },
      { number: 5, rank: 4, section: 'ready' },
      { number: 3, rank: 5, section: 'inbox' },
      { number: 6, rank: 6, section: 'inbox' },
      { number: 7, rank: 7, section: 'inbox' }
    ])
    expect(ordered[4]?.updatedAt).toEqual(doneUpdatedAt)
    expect(moved.map(({ key, backlogSection, rank }) => ({ key, backlogSection, rank }))).toEqual([
      { key: 'CF-4', backlogSection: 'ready', rank: 3 },
      { key: 'CF-5', backlogSection: 'ready', rank: 4 }
    ])
    expect(events).toHaveLength(2)
    expect(events.map(event => event.payload).sort((left, right) =>
      String(left.key).localeCompare(String(right.key))
    )).toEqual([
      {
        key: 'CF-4',
        previousBacklogSection: 'refined',
        backlogSection: 'ready',
        previousRank: 4,
        rank: 3
      },
      {
        key: 'CF-5',
        previousBacklogSection: 'refined',
        backlogSection: 'ready',
        previousRank: 5,
        rank: 4
      }
    ])
  })
})

test('moves cards across multiple sections into the section above', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await createBacklog(transaction)

    await moveBacklogCards(transaction, ownerId, projectId, {
      fromSection: 'refined',
      toSection: 'ready',
      cardKeys: ['CF-4', 'CF-5', 'CF-6', 'CF-7']
    })

    const ordered = await orderedCards(transaction, projectId)
    expect(ordered.map(item => ({ number: item.number, section: item.section }))).toEqual([
      { number: 1, section: 'ready' },
      { number: 2, section: 'ready' },
      { number: 4, section: 'ready' },
      { number: 5, section: 'ready' },
      { number: 6, section: 'ready' },
      { number: 7, section: 'ready' },
      { number: 3, section: 'inbox' }
    ])
  })
})

test.each([
  {
    name: 'Ready into Refined',
    fromSection: 'ready' as const,
    toSection: 'refined' as const,
    cardKeys: ['CF-2'],
    activeOrder: [1, 2, 4, 5, 6, 7]
  },
  {
    name: 'Refined into Inbox',
    fromSection: 'refined' as const,
    toSection: 'inbox' as const,
    cardKeys: ['CF-5'],
    activeOrder: [1, 2, 4, 5, 6, 7]
  },
  {
    name: 'Inbox into Refined',
    fromSection: 'inbox' as const,
    toSection: 'refined' as const,
    cardKeys: ['CF-6'],
    activeOrder: [1, 2, 4, 5, 6, 7]
  }
])('moves the section edge from $name', async ({ fromSection, toSection, cardKeys, activeOrder }) => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await createBacklog(transaction)

    await moveBacklogCards(transaction, ownerId, projectId, {
      fromSection,
      toSection,
      cardKeys
    })

    const ordered = await orderedCards(transaction, projectId)
    const active = ordered.filter(item => item.status !== 'done')

    expect(active.map(item => item.number)).toEqual(activeOrder)
    expect(active.find(item => item.number === Number(cardKeys[0]?.slice(3)))?.section).toBe(toSection)
  })
})

test('rejects inaccessible and stale moves without changing cards', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherOwnerId, projectId } = await createBacklog(transaction)
    const input = {
      fromSection: 'refined' as const,
      toSection: 'ready' as const,
      cardKeys: ['CF-4']
    }

    await expect(moveBacklogCards(transaction, otherOwnerId, projectId, input))
      .rejects.toBeInstanceOf(BacklogCardsNotFoundError)
    await expect(moveBacklogCards(transaction, ownerId, projectId, {
      ...input,
      cardKeys: ['CF-5']
    })).rejects.toBeInstanceOf(BacklogCardsConflictError)
    await expect(moveBacklogCards(transaction, ownerId, projectId, {
      ...input,
      cardKeys: ['CF-5', 'CF-4']
    })).rejects.toBeInstanceOf(BacklogCardsConflictError)
    await expect(moveBacklogCards(transaction, ownerId, projectId, {
      ...input,
      cardKeys: ['CF-3']
    })).rejects.toBeInstanceOf(BacklogCardsConflictError)
    await expect(moveBacklogCards(transaction, ownerId, projectId, {
      ...input,
      cardKeys: ['CF-99']
    })).rejects.toBeInstanceOf(BacklogCardsNotFoundError)

    expect((await orderedCards(transaction, projectId)).map(item => item.number))
      .toEqual([1, 2, 3, 4, 5, 6, 7])
  })
})

test('rolls back every card when an event cannot be stored', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await createBacklog(transaction)
    await transaction.execute(sql`
      alter table ${domainEvent}
      add constraint domain_event_reject_bulk_move
      check (${domainEvent.type} <> 'card.moved')
    `)

    await expect(moveBacklogCards(transaction, ownerId, projectId, {
      fromSection: 'refined',
      toSection: 'ready',
      cardKeys: ['CF-4', 'CF-5']
    })).rejects.toThrow()

    expect((await orderedCards(transaction, projectId)).map(({ number, rank, section }) => ({
      number,
      rank,
      section
    }))).toEqual([
      { number: 1, rank: 1, section: 'ready' },
      { number: 2, rank: 2, section: 'ready' },
      { number: 3, rank: 3, section: 'inbox' },
      { number: 4, rank: 4, section: 'refined' },
      { number: 5, rank: 5, section: 'refined' },
      { number: 6, rank: 6, section: 'inbox' },
      { number: 7, rank: 7, section: 'inbox' }
    ])
  })
})

// Ready, Sprint A, Refined, Sprint B, Inbox: the extra sections have uuid keys and sit between the defaults.
async function createFiveSections(transaction: DatabaseTransaction) {
  const { ownerId, otherOwnerId, projectId } = await createBacklog(transaction)
  await transaction.delete(domainEvent).where(eq(domainEvent.projectId, projectId))
  await transaction.delete(card).where(eq(card.projectId, projectId))
  const sprintA = await insertSectionAt(transaction, projectId, 'Sprint A', 1)
  const sprintB = await insertSectionAt(transaction, projectId, 'Sprint B', 3)

  await transaction.insert(card).values([
    { projectId, number: 1, rank: 1, title: 'Ready', backlogSection: 'ready' },
    { projectId, number: 2, rank: 2, title: 'A one', backlogSection: sprintA },
    { projectId, number: 3, rank: 3, title: 'A two', backlogSection: sprintA },
    { projectId, number: 4, rank: 4, title: 'Refined', backlogSection: 'refined' },
    { projectId, number: 5, rank: 5, title: 'B one', backlogSection: sprintB },
    { projectId, number: 6, rank: 6, title: 'Inbox', backlogSection: 'inbox' }
  ])

  return { ownerId, otherOwnerId, projectId, sprintA, sprintB }
}

test('moves a boundary up across sections that exist only in the project, by stored position', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, sprintA, sprintB } = await createFiveSections(transaction)

    await moveBacklogCards(transaction, ownerId, projectId, {
      fromSection: sprintA,
      toSection: 'ready',
      cardKeys: ['CF-2', 'CF-3', 'CF-4']
    })

    expect((await orderedCards(transaction, projectId)).map(item => [item.number, item.section])).toEqual([
      [1, 'ready'], [2, 'ready'], [3, 'ready'], [4, 'ready'], [5, sprintB], [6, 'inbox']
    ])
  })
})

test('moves a boundary down into the next section by stored position', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, sprintA, sprintB } = await createFiveSections(transaction)

    // Only cards at or above Sprint B may move down, and the last of them go first.
    await moveBacklogCards(transaction, ownerId, projectId, {
      fromSection: sprintB,
      toSection: 'inbox',
      cardKeys: ['CF-5']
    })
    await moveBacklogCards(transaction, ownerId, projectId, {
      fromSection: 'ready',
      toSection: sprintA,
      cardKeys: ['CF-1']
    })

    expect((await orderedCards(transaction, projectId)).map(item => [item.number, item.section])).toEqual([
      [1, sprintA], [2, sprintA], [3, sprintA], [4, 'refined'], [5, 'inbox'], [6, 'inbox']
    ])
  })
})

test('moves cards into an empty section at its stored position', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, sprintA, sprintB } = await createFiveSections(transaction)
    const empty = await insertSectionAt(transaction, projectId, 'Empty', 2)

    await moveBacklogCards(transaction, ownerId, projectId, {
      fromSection: 'refined',
      toSection: empty,
      cardKeys: ['CF-4']
    })

    expect((await orderedCards(transaction, projectId)).map(item => [item.number, item.section])).toEqual([
      [1, 'ready'], [2, sprintA], [3, sprintA], [4, empty], [5, sprintB], [6, 'inbox']
    ])
  })
})

test('rejects a section that is not in the project', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await createFiveSections(transaction)
    const other = await createBacklog(transaction, 'OT')
    const foreignKey = await insertSectionAt(transaction, other.projectId, 'Foreign', 0)

    for (const missing of [randomUUID(), foreignKey]) {
      await expect(moveBacklogCards(transaction, ownerId, projectId, {
        fromSection: 'refined', toSection: missing, cardKeys: ['CF-4']
      })).rejects.toBeInstanceOf(SectionNotFoundError)
      await expect(moveBacklogCards(transaction, ownerId, projectId, {
        fromSection: missing, toSection: 'ready', cardKeys: ['CF-4']
      })).rejects.toBeInstanceOf(SectionNotFoundError)
    }
  })
})
