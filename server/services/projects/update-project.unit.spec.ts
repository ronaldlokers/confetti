import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { renameProject } from './update-project'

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
  const ownerId = randomUUID()
  const otherId = randomUUID()
  await transaction.insert(user).values([
    { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
    { id: otherId, name: 'Other', email: `${otherId}@example.com` }
  ])
  const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF' }).returning()
  await syncProjectOwners(transaction)
  return { ownerId, otherId, projectId: created!.id }
}

const events = (transaction: DatabaseTransaction, projectId: string) =>
  transaction.select().from(domainEvent).where(eq(domainEvent.projectId, projectId))

test('renames the project, keeps its prefix and writes project.renamed', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)

    await expect(renameProject(transaction as never, ownerId, projectId, { name: ' Sprinkles ' })).resolves.toBe(true)

    const [stored] = await transaction.select().from(project).where(eq(project.id, projectId))
    expect(stored).toMatchObject({ name: 'Sprinkles', prefix: 'CF' })
    expect(await events(transaction, projectId)).toEqual([
      expect.objectContaining({
        type: 'project.renamed',
        version: 1,
        actorId: ownerId,
        aggregateType: 'project',
        aggregateId: projectId,
        payload: { name: 'Sprinkles', previousName: 'Confetti' }
      })
    ])
  })
})

test('writes no event for the same name', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)

    await expect(renameProject(transaction as never, ownerId, projectId, { name: 'Confetti' })).resolves.toBe(true)
    expect(await events(transaction, projectId)).toEqual([])
  })
})

test('leaves a project of someone else alone', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { otherId, projectId } = await seed(transaction)

    await expect(renameProject(transaction as never, otherId, projectId, { name: 'Stolen' })).resolves.toBe(false)

    const [stored] = await transaction.select().from(project).where(eq(project.id, projectId))
    expect(stored!.name).toBe('Confetti')
    expect(await events(transaction, projectId)).toEqual([])
  })
})

test('rejects a blank or too long name before touching the database', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)

    for (const name of ['  ', 'C'.repeat(101)]) {
      await expect(renameProject(transaction as never, ownerId, projectId, { name })).rejects.toThrow()
    }
    expect(await events(transaction, projectId)).toEqual([])
  })
})
