import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { createDefaultSections } from '#server/services/projects/sections'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { resolveCardReferences, searchCardReferences } from './card-references'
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

async function inRolledBackTransaction(run: (transaction: DatabaseTransaction) => Promise<void>) {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      await run(transaction)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
  throw new Error('Test transaction was not rolled back')
}

async function seed(transaction: DatabaseTransaction) {
  const ownerId = randomUUID()
  const otherOwnerId = randomUUID()
  await transaction.insert(user).values([
    { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
    { id: otherOwnerId, name: 'Other', email: `${otherOwnerId}@example.com` }
  ])
  const [own, second, foreign] = await transaction.insert(project).values([
    { ownerId, name: 'Refs', prefix: 'RFA' },
    { ownerId, name: 'Second', prefix: 'RFB' },
    { ownerId: otherOwnerId, name: 'Foreign', prefix: 'RFC' }
  ]).returning()
  await syncProjectOwners(transaction)
  for (const created of [own!, second!, foreign!]) await createDefaultSections(transaction, created.id)

  const [epic] = await transaction.insert(card).values({ projectId: own!.id, number: 1, rank: 1, type: 'epic', title: 'Project epics' }).returning()
  const [issue] = await transaction.insert(card).values({
    projectId: own!.id, number: 2, rank: 2, title: 'Filter the backlog', statusId: await statusIdOf(transaction, own!.id, 'in_progress'), epicId: epic!.id
  }).returning()
  await transaction.insert(card).values([
    { projectId: own!.id, number: 3, rank: 3, type: 'task', parentCardId: issue!.id, title: 'Task one', statusId: await statusIdOf(transaction, own!.id, 'done') },
    { projectId: own!.id, number: 4, rank: 4, type: 'task', parentCardId: issue!.id, title: 'Task two' },
    { projectId: second!.id, number: 1, rank: 1, title: 'Second project card' },
    { projectId: foreign!.id, number: 1, rank: 1, title: 'Secret title' }
  ])
  return { ownerId, own: own!, second: second! }
}

test('resolves visible keys with epic and task progress, and leaves out the rest', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const { ownerId } = await seed(transaction)
    const references = await resolveCardReferences(transaction, ownerId, ['RFA-2', 'RFA-2', 'RFB-1', 'RFC-1', 'RFA-99', 'not a key'])

    expect(references.toSorted((a, b) => a.key.localeCompare(b.key))).toEqual([
      {
        key: 'RFA-2',
        type: 'issue',
        title: 'Filter the backlog',
        status: 'in_progress',
        epic: { key: 'RFA-1', title: 'Project epics' },
        taskCount: 2,
        doneTaskCount: 1
      },
      { key: 'RFB-1', type: 'issue', title: 'Second project card', status: 'todo', epic: null, taskCount: 0, doneTaskCount: 0 }
    ])
  })
})

test('an API token resolves only the projects it may read', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const { ownerId, own } = await seed(transaction)
    const references = await resolveCardReferences(transaction, ownerId, ['RFA-2', 'RFB-1'], [own.id])

    expect(references.map(reference => reference.key)).toEqual(['RFA-2'])
  })
})

test('searches a project by title or key, exact key first, without the excluded card', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const { ownerId, own } = await seed(transaction)

    expect((await searchCardReferences(transaction, ownerId, own.id, 'task')).map(found => found.key).toSorted())
      .toEqual(['RFA-3', 'RFA-4'])
    expect((await searchCardReferences(transaction, ownerId, own.id, 'rfa-4'))[0]?.key).toBe('RFA-4')
    expect((await searchCardReferences(transaction, ownerId, own.id, '', 'RFA-2')).map(found => found.key))
      .not.toContain('RFA-2')
    expect(await searchCardReferences(transaction, ownerId, own.id, '100%_')).toEqual([])
  })
})

test('search returns at most 8 cards', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const { ownerId, own } = await seed(transaction)
    await transaction.insert(card).values(Array.from({ length: 10 }, (_, index) => ({
      projectId: own.id, number: 10 + index, rank: 10 + index, title: `Bulk ${index}`
    })))

    expect(await searchCardReferences(transaction, ownerId, own.id, 'bulk')).toHaveLength(8)
  })
})

test('the link picker searches every active project of the owner and names the other project', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const { ownerId, own, second } = await seed(transaction)
    const search = () => searchCardReferences(transaction, ownerId, own.id, 'card', undefined, true)

    expect(await searchCardReferences(transaction, ownerId, own.id, 'card')).toEqual([])
    expect(await search()).toEqual([expect.objectContaining({ key: 'RFB-1', project: 'Second' })])
    expect(await searchCardReferences(transaction, ownerId, own.id, 'card', undefined, true, [own.id])).toEqual([])
    expect((await searchCardReferences(transaction, ownerId, own.id, 'filter', undefined, true))[0]).not.toHaveProperty('project')
    await transaction.update(project).set({ archivedAt: new Date() }).where(eq(project.id, second.id))
    expect(await search()).toEqual([])
  })
})
