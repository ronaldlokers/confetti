import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { getProject } from './get-project'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

test('gets a project only for its owner', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      const otherOwnerId = randomUUID()

      await transaction.insert(user).values([
        { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
        { id: otherOwnerId, name: 'Other owner', email: `${otherOwnerId}@example.com` }
      ])
      const [created] = await transaction
        .insert(project)
        .values({ ownerId, name: 'Confetti', prefix: 'CF' })
        .returning()

      if (!created) {
        throw new Error('Project was not returned after creation')
      }

      await expect(getProject(transaction, created.id, ownerId)).resolves.toMatchObject({
        id: created.id,
        ownerId
      })
      await expect(getProject(transaction, created.id, otherOwnerId)).resolves.toBeUndefined()
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})
