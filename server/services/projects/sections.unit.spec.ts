import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { section } from '#server/database/schema/section'
import { createProject } from './create-project'
import { listSections } from './sections'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

async function createOwner(transaction: DatabaseTransaction) {
  const id = randomUUID()
  await transaction.insert(user).values({ id, name: 'Owner', email: `${id}@example.com` })
  return id
}

test('lists the sections of an owned project by position, and nothing for anyone else', async () => {
  try {
    await database.transaction(async (transaction) => {
      const ownerId = await createOwner(transaction)
      const otherId = await createOwner(transaction)
      const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })
      const extra = randomUUID()
      // Inserted last but positioned first, so the order cannot be the insertion order.
      await transaction.insert(section).values({ projectId: created.id, key: extra, name: 'Sprint 1', position: -1 })

      await expect(listSections(transaction, created.id, ownerId)).resolves.toEqual([
        { key: extra, name: 'Sprint 1', position: -1 },
        { key: 'ready', name: 'Ready', position: 0 },
        { key: 'refined', name: 'Refined', position: 1 },
        { key: 'inbox', name: 'Inbox', position: 2 }
      ])
      await expect(listSections(transaction, created.id, otherId)).resolves.toBeUndefined()
      await expect(listSections(transaction, randomUUID(), ownerId)).resolves.toBeUndefined()
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})
