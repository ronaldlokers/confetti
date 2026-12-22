import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { getProjectOverview } from './get-project-overview'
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

// Wednesday 9 December 2026; in Amsterdam (UTC+1) the week started on Monday 7 December at 00:00 local.
const now = new Date('2026-12-09T12:00:00Z')
const zone = 'Europe/Amsterdam'

type Seed = { number: number, title?: string, type?: 'issue' | 'epic' | 'task', status: 'todo' | 'in_progress' | 'done', epic?: number }
type Move = { number: number, status: 'todo' | 'in_progress' | 'done', at: string }

// Runs `body` with a project of cards and their status-change events, rolled back afterwards.
async function withProject(
  cards: Seed[],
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
      const epics = cards.filter(seed => seed.type === 'epic')
      const inserted = !epics.length
        ? []
        : await transaction.insert(card).values(epics.map(seed => ({
            projectId, number: seed.number, rank: seed.number, title: seed.title ?? `Card ${seed.number}`, type: 'epic' as const, statusId: statusIds[seed.status]
          }))).returning({ id: card.id, number: card.number })
      const parent = cards.find(seed => seed.type !== 'epic' && seed.type !== 'task')
      const rest = cards.filter(seed => seed.type !== 'epic').map(seed => ({ seed, id: randomUUID() }))
      const parentId = rest.find(row => row.seed === parent)?.id
      const issues = rest.filter(row => row.seed.type !== 'task').concat(rest.filter(row => row.seed.type === 'task'))
      await transaction.insert(card).values(issues.map(({ seed, id }) => ({
        id,
        projectId,
        number: seed.number,
        rank: seed.number,
        title: seed.title ?? `Card ${seed.number}`,
        type: seed.type ?? 'issue',
        statusId: statusIds[seed.status],
        epicId: seed.epic ? inserted.find(epic => epic.number === seed.epic)!.id : undefined,
        parentCardId: seed.type === 'task' ? parentId : undefined
      })))
      const idOf = (number: number) => [...inserted, ...rest.map(row => ({ id: row.id, number: row.seed.number }))].find(row => row.number === number)!.id
      if (moves.length) {
        await transaction.insert(domainEvent).values(moves.map(move => ({
          type: 'card.updated',
          version: 1,
          actorId: ownerId,
          projectId,
          aggregateType: 'card',
          aggregateId: idOf(move.number),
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

test('returns nothing for a project of someone else', async () => {
  await withProject([{ number: 1, status: 'todo' }], [], async (transaction, { projectId }) => {
    await expect(getProjectOverview(transaction, projectId, randomUUID(), zone, now)).resolves.toBeUndefined()
  })
})

test('buckets done issues per Monday-based week in the zone, newest week last', async () => {
  await withProject(
    [1, 2, 3, 4, 5].map(number => ({ number, status: 'done' as const })),
    [
      { number: 1, status: 'done', at: '2026-12-06T23:30:00Z' }, // Monday 00:30 in Amsterdam, still Sunday in UTC
      { number: 2, status: 'done', at: '2026-12-06T22:59:00Z' }, // Sunday 23:59 in Amsterdam: the week before
      { number: 3, status: 'done', at: '2026-12-08T09:00:00Z' },
      { number: 4, status: 'done', at: '2026-10-01T09:00:00Z' }, // older than eight weeks
      { number: 5, status: 'done', at: '2026-10-19T09:00:00Z' } // Monday 19 Oct 00:00 .. 11:00 local: the oldest week shown is 19 Oct
    ],
    async (transaction, { projectId, ownerId }) => {
      const { throughput } = (await getProjectOverview(transaction, projectId, ownerId, zone, now))!
      expect(throughput.map(week => week.weekStart)).toEqual([
        '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'
      ])
      expect(throughput.map(week => week.done)).toEqual([1, 0, 0, 0, 0, 0, 1, 2])

      // The same instants in UTC: the Monday boundary moves by an hour.
      const utc = (await getProjectOverview(transaction, projectId, ownerId, undefined, now))!.throughput
      expect(utc.slice(-2).map(week => week.done)).toEqual([2, 1])
    }
  )
})

test('counts a card reopened and completed again in one week once', async () => {
  await withProject(
    [{ number: 1, status: 'done' }, { number: 2, status: 'done' }],
    [
      { number: 1, status: 'done', at: '2026-12-07T09:00:00Z' },
      { number: 1, status: 'todo', at: '2026-12-07T10:00:00Z' },
      { number: 1, status: 'done', at: '2026-12-08T10:00:00Z' },
      { number: 2, status: 'done', at: '2026-12-01T10:00:00Z' },
      { number: 2, status: 'todo', at: '2026-12-02T10:00:00Z' },
      { number: 2, status: 'done', at: '2026-12-08T10:00:00Z' } // another week: once in each
    ],
    async (transaction, { projectId, ownerId }) => {
      const { throughput } = (await getProjectOverview(transaction, projectId, ownerId, zone, now))!
      expect(throughput.slice(-2).map(week => week.done)).toEqual([1, 2])
    }
  )
})

test('leaves tasks and epics out of every list', async () => {
  await withProject(
    [
      { number: 1, type: 'epic', status: 'done' },
      { number: 2, status: 'done' },
      { number: 3, type: 'task', status: 'done' },
      { number: 4, status: 'in_progress' }
    ],
    [
      { number: 1, status: 'done', at: '2026-12-08T09:00:00Z' },
      { number: 2, status: 'done', at: '2026-12-08T10:00:00Z' },
      { number: 3, status: 'done', at: '2026-12-08T11:00:00Z' },
      { number: 4, status: 'in_progress', at: '2026-12-08T12:00:00Z' }
    ],
    async (transaction, { projectId, ownerId }) => {
      const overview = (await getProjectOverview(transaction, projectId, ownerId, zone, now))!
      expect(overview.throughput.at(-1)?.done).toBe(1)
      expect(overview.recentlyDone.map(row => row.key)).toEqual(['CF-2'])
      expect(Object.keys(overview.inProgressSince)).toEqual(['CF-4'])
    }
  )
})

test('recently done is newest first, at most five, with the epic, and drops cards reopened afterwards', async () => {
  const numbers = [2, 3, 4, 5, 6, 7, 8, 9]
  await withProject(
    [{ number: 1, type: 'epic', title: 'The epic', status: 'todo' }, ...numbers.map(number => ({ number, status: 'done' as const, epic: number === 9 ? 1 : undefined }))],
    [
      ...numbers.map(number => ({ number, status: 'done' as const, at: `2026-12-0${number - 1}T10:00:00Z` })), // 2 is the oldest, 9 the newest
      { number: 8, status: 'todo', at: '2026-12-08T12:00:00Z' }, // reopened ...
      { number: 7, status: 'todo', at: '2026-12-07T12:00:00Z' }, // ... and done again
      { number: 7, status: 'done', at: '2026-12-07T13:00:00Z' }
    ],
    async (transaction, { projectId, ownerId }) => {
      // CF-8 was reopened, but its card status is still done: the latest event decides.
      const { recentlyDone } = (await getProjectOverview(transaction, projectId, ownerId, zone, now))!
      expect(recentlyDone.map(row => row.key)).toEqual(['CF-9', 'CF-7', 'CF-6', 'CF-5', 'CF-4'])
      expect(recentlyDone[0]).toEqual({ key: 'CF-9', title: 'Card 9', epic: { key: 'CF-1', title: 'The epic' }, doneAt: '2026-12-08T10:00:00.000Z' })
      expect(recentlyDone[1]?.epic).toBeNull()
    }
  )
})

test('recently done drops a card that is no longer done', async () => {
  await withProject(
    [{ number: 1, status: 'todo' }],
    [{ number: 1, status: 'done', at: '2026-12-08T10:00:00Z' }],
    async (transaction, { projectId, ownerId }) => {
      expect((await getProjectOverview(transaction, projectId, ownerId, zone, now))!.recentlyDone).toEqual([])
    }
  )
})

test('in progress since is the latest move to in progress, only for cards in progress now', async () => {
  await withProject(
    [{ number: 1, status: 'in_progress' }, { number: 2, status: 'in_progress' }, { number: 3, status: 'done' }, { number: 4, status: 'todo' }],
    [
      { number: 1, status: 'in_progress', at: '2026-12-01T10:00:00Z' },
      { number: 1, status: 'todo', at: '2026-12-02T10:00:00Z' },
      { number: 1, status: 'in_progress', at: '2026-12-03T10:00:00Z' },
      { number: 3, status: 'in_progress', at: '2026-12-03T10:00:00Z' },
      { number: 3, status: 'done', at: '2026-12-04T10:00:00Z' }
    ],
    async (transaction, { projectId, ownerId }) => {
      // CF-2 has no event: the page falls back to the card's own updated time.
      expect((await getProjectOverview(transaction, projectId, ownerId, zone, now))!.inProgressSince)
        .toEqual({ 'CF-1': '2026-12-03T10:00:00.000Z' })
    }
  )
})
