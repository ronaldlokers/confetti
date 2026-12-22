import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardCustomFieldValue } from '#server/database/schema/card-custom-field-value'
import { domainEvent } from '#server/database/schema/domain-event'
import { cardLabel, label } from '#server/database/schema/label'
import { project } from '#server/database/schema/project'
import { listBoardCards } from './list-board-cards'
import { createCustomField, updateCustomField } from '#server/services/projects/custom-fields'
import { createDefaultSections } from '#server/services/projects/sections'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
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

const now = new Date('2026-12-12T12:00:00Z')
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString()

type Seed = { number: number, status: 'todo' | 'in_progress' | 'done' }
type Move = { number: number, status: 'todo' | 'in_progress' | 'done', at: string }

// Runs `body` with a project of ready issues (rank = number) and their status-change events, rolled back afterwards.
async function withBoard(
  seeds: Seed[],
  moves: Move[],
  body: (transaction: DatabaseTransaction, ids: { projectId: string, ownerId: string }) => Promise<void>
) {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF' }).returning()
      await syncProjectOwners(transaction)
      await createDefaultSections(transaction, created!.id)
      const projectId = created!.id
      const statusIds = { todo: await statusIdOf(transaction, projectId, 'todo'), in_progress: await statusIdOf(transaction, projectId, 'in_progress'), done: await statusIdOf(transaction, projectId, 'done') }
      const inserted = await transaction.insert(card).values(seeds.map(seed => ({
        projectId, number: seed.number, rank: seed.number, title: `Card ${seed.number}`, type: 'issue' as const, backlogSection: 'ready' as const, statusId: statusIds[seed.status]
      }))).returning({ id: card.id, number: card.number })
      if (moves.length) {
        await transaction.insert(domainEvent).values(moves.map(move => ({
          type: 'card.updated',
          version: 1,
          actorId: ownerId,
          projectId,
          aggregateType: 'card',
          aggregateId: inserted.find(row => row.number === move.number)!.id,
          payload: { key: `CF-${move.number}`, changes: { status: move.status } },
          occurredAt: new Date(move.at)
        })))
      }
      await body(transaction, { projectId, ownerId })
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
}

const keys = async (transaction: DatabaseTransaction, projectId: string, ownerId: string, done?: 'recent' | 'all') =>
  (await listBoardCards(transaction, projectId, ownerId, done, now))!.map(item => item.key)

test('returns nothing for a project of someone else', async () => {
  await withBoard([{ number: 1, status: 'todo' }], [], async (transaction, { projectId }) => {
    await expect(listBoardCards(transaction, projectId, randomUUID(), 'recent', now)).resolves.toBeUndefined()
  })
})

test('Done holds cards finished within 14 days, most recent first; done=all adds the older ones', async () => {
  await withBoard(
    [1, 2, 3, 4].map(number => ({ number, status: 'done' as const })),
    [
      { number: 1, status: 'done', at: daysAgo(13) },
      { number: 2, status: 'done', at: daysAgo(15) },
      { number: 3, status: 'done', at: daysAgo(2) },
      { number: 4, status: 'done', at: daysAgo(40) }
    ],
    async (transaction, { projectId, ownerId }) => {
      expect(await keys(transaction, projectId, ownerId)).toEqual(['CF-3', 'CF-1'])
      expect(await keys(transaction, projectId, ownerId, 'recent')).toEqual(['CF-3', 'CF-1'])
      expect(await keys(transaction, projectId, ownerId, 'all')).toEqual(['CF-3', 'CF-1', 'CF-2', 'CF-4'])
    }
  )
})

test('a card reopened and finished again counts from the new completion date', async () => {
  await withBoard(
    [{ number: 1, status: 'done' }],
    [
      { number: 1, status: 'done', at: daysAgo(30) },
      { number: 1, status: 'in_progress', at: daysAgo(20) },
      { number: 1, status: 'done', at: daysAgo(1) }
    ],
    async (transaction, { projectId, ownerId }) => {
      expect(await keys(transaction, projectId, ownerId)).toEqual(['CF-1'])
    }
  )
})

test('a card finished long ago and reopened since is not in Done, and neither is one whose latest change is not done', async () => {
  await withBoard(
    [{ number: 1, status: 'in_progress' }, { number: 2, status: 'done' }],
    [
      { number: 1, status: 'done', at: daysAgo(3) },
      { number: 1, status: 'in_progress', at: daysAgo(1) },
      { number: 2, status: 'done', at: daysAgo(3) },
      { number: 2, status: 'in_progress', at: daysAgo(1) } // done by some other path since: latest change is not done
    ],
    async (transaction, { projectId, ownerId }) => {
      const cards = (await listBoardCards(transaction, projectId, ownerId, 'recent', now))!
      expect(cards.map(item => [item.key, item.status])).toEqual([['CF-1', 'in_progress']])
      expect((await listBoardCards(transaction, projectId, ownerId, 'all', now))!.map(item => item.key)).toEqual(['CF-1', 'CF-2'])
    }
  )
})

test('a done card without any status event counts as old', async () => {
  await withBoard([{ number: 1, status: 'done' }], [], async (transaction, { projectId, ownerId }) => {
    expect(await keys(transaction, projectId, ownerId)).toEqual([])
    expect(await keys(transaction, projectId, ownerId, 'all')).toEqual(['CF-1'])
  })
})

test('To Do and In Progress are unchanged, in rank order, whatever their age', async () => {
  await withBoard(
    [{ number: 1, status: 'in_progress' }, { number: 2, status: 'todo' }, { number: 3, status: 'done' }, { number: 4, status: 'todo' }],
    [
      { number: 1, status: 'in_progress', at: daysAgo(90) },
      { number: 3, status: 'done', at: daysAgo(90) }
    ],
    async (transaction, { projectId, ownerId }) => {
      expect(await keys(transaction, projectId, ownerId)).toEqual(['CF-1', 'CF-2', 'CF-4'])
      expect(await keys(transaction, projectId, ownerId, 'all')).toEqual(['CF-3', 'CF-1', 'CF-2', 'CF-4'])
    }
  )
})

test('shows the cards of the section the project chose, not of Ready', async () => {
  await withBoard([{ number: 1, status: 'todo' }, { number: 2, status: 'todo' }], [], async (transaction, { projectId, ownerId }) => {
    await transaction.update(card).set({ backlogSection: 'refined' }).where(and(eq(card.projectId, projectId), eq(card.number, 2)))
    expect(await keys(transaction, projectId, ownerId)).toEqual(['CF-1'])

    await transaction.update(project).set({ boardSectionKey: 'refined' }).where(eq(project.id, projectId))
    expect(await keys(transaction, projectId, ownerId)).toEqual(['CF-2'])
  })
})

test('returns each card\'s labels, archived ones marked, by name ignoring case, and none of another card', async () => {
  await withBoard([{ number: 1, status: 'todo' }, { number: 2, status: 'todo' }, { number: 3, status: 'todo' }], [], async (transaction, { projectId, ownerId }) => {
    const cards = await transaction.select({ id: card.id, number: card.number }).from(card).where(eq(card.projectId, projectId))
    const cardId = (number: number) => cards.find(row => row.number === number)!.id
    const [ui, Api, bug] = await transaction.insert(label).values([
      { projectId, name: 'ui', color: 'teal' },
      { projectId, name: 'Api', color: 'orange' },
      { projectId, name: 'bug', color: 'red', archivedAt: now }
    ]).returning()
    await transaction.insert(cardLabel).values([
      { projectId, cardId: cardId(1), labelId: ui!.id },
      { projectId, cardId: cardId(1), labelId: bug!.id },
      { projectId, cardId: cardId(1), labelId: Api!.id },
      { projectId, cardId: cardId(2), labelId: ui!.id }
    ])

    const labels = (await listBoardCards(transaction, projectId, ownerId, 'recent', now))!.map(item => [item.key, item.labels])
    expect(labels).toEqual([
      ['CF-1', [
        { id: Api!.id, name: 'Api', color: 'orange', archived: false },
        { id: bug!.id, name: 'bug', color: 'red', archived: true },
        { id: ui!.id, name: 'ui', color: 'teal', archived: false }
      ]],
      ['CF-2', [{ id: ui!.id, name: 'ui', color: 'teal', archived: false }]],
      ['CF-3', []]
    ])
  })
})

test('with labels, keeps the cards carrying any of them, archived labels too', async () => {
  await withBoard([1, 2, 3, 4].map(number => ({ number, status: 'todo' as const })), [], async (transaction, { projectId, ownerId }) => {
    const cards = await transaction.select({ id: card.id, number: card.number }).from(card).where(eq(card.projectId, projectId))
    const cardId = (number: number) => cards.find(row => row.number === number)!.id
    const [ui, api, old] = await transaction.insert(label).values([
      { projectId, name: 'ui', color: 'teal' },
      { projectId, name: 'api', color: 'orange' },
      { projectId, name: 'old', color: 'slate', archivedAt: now }
    ]).returning()
    await transaction.insert(cardLabel).values([
      { projectId, cardId: cardId(1), labelId: ui!.id },
      { projectId, cardId: cardId(1), labelId: api!.id },
      { projectId, cardId: cardId(2), labelId: api!.id },
      { projectId, cardId: cardId(3), labelId: old!.id }
    ])
    const filtered = async (labelIds: string[]) =>
      (await listBoardCards(transaction, projectId, ownerId, 'recent', now, { label: labelIds }))!.map(item => item.key)

    expect(await filtered([ui!.id, api!.id])).toEqual(['CF-1', 'CF-2'])
    expect(await filtered([old!.id])).toEqual(['CF-3'])
    expect(await filtered([])).toEqual(['CF-1', 'CF-2', 'CF-3', 'CF-4'])
  })
})

test('returns the values of fields shown on cards in field order, without empty, unchecked, hidden or archived ones', async () => {
  await withBoard([{ number: 1, status: 'todo' }, { number: 2, status: 'todo' }], [], async (transaction, { projectId, ownerId }) => {
    const create = async (input: Parameters<typeof createCustomField>[3], showOnCard = true) => {
      const field = (await createCustomField(transaction as never, ownerId, projectId, input))!
      if (showOnCard) await updateCustomField(transaction as never, ownerId, projectId, field.id, { showOnCard })
      return field
    }
    const followUp = await create({ name: 'Follow-up', type: 'date' })
    const stage = await create({ name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }, { name: 'Interview' }] })
    const remote = await create({ name: 'Remote', type: 'checkbox' })
    const hours = await create({ name: 'Hours', type: 'number' })
    const salary = await create({ name: 'Salary', type: 'currency', currency: 'EUR' }, false)
    const [first, second] = await transaction.select({ id: card.id }).from(card).where(eq(card.projectId, projectId)).orderBy(card.number)
    const value = (cardId: string, fieldId: string, column: Partial<typeof cardCustomFieldValue.$inferInsert>) => ({ projectId, cardId, fieldId, ...column })
    await transaction.insert(cardCustomFieldValue).values([
      value(first!.id, stage.id, { optionId: stage.options[1]!.id }),
      value(first!.id, followUp.id, { dateValue: '2026-12-28' }),
      value(first!.id, salary.id, { numberValue: '62000.00' }),
      value(first!.id, hours.id, { numberValue: '32' }),
      value(second!.id, remote.id, { booleanValue: false })
    ])

    const [one, two] = (await listBoardCards(transaction, projectId, ownerId, 'recent', now))!
    expect(one!.customFields).toEqual([
      { id: followUp.id, name: 'Follow-up', type: 'date', currency: null, value: '2026-12-28' },
      { id: stage.id, name: 'Stage', type: 'single_select', currency: null, value: 'Interview' },
      { id: hours.id, name: 'Hours', type: 'number', currency: null, value: 32 }
    ])
    // An unchecked box is left out like an empty value.
    expect(two!.customFields).toEqual([])

    await transaction.insert(cardCustomFieldValue).values(value(second!.id, salary.id, { numberValue: '48500.00' }))
    await updateCustomField(transaction as never, ownerId, projectId, stage.id, { archived: true })
    await updateCustomField(transaction as never, ownerId, projectId, salary.id, { showOnCard: true })
    const [again, secondAgain] = (await listBoardCards(transaction, projectId, ownerId, 'recent', now))!
    expect(again!.customFields!.map(field => field.name)).toEqual(['Follow-up', 'Hours', 'Salary'])
    expect(secondAgain!.customFields).toEqual([{ id: salary.id, name: 'Salary', type: 'currency', currency: 'EUR', value: '48500.00' }])
  })
})
