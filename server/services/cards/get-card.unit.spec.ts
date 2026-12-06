import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { getCard } from './get-card'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

test('gets a card by key only for its project owner', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      const otherOwnerId = randomUUID()

      await transaction.insert(user).values([
        { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
        { id: otherOwnerId, name: 'Other owner', email: `${otherOwnerId}@example.com` }
      ])
      const [createdProject] = await transaction
        .insert(project)
        .values({ ownerId, name: 'Confetti', prefix: 'CF' })
        .returning()

      if (!createdProject) {
        throw new Error('Project was not returned after creation')
      }

      await transaction.insert(card).values({
        projectId: createdProject.id,
        number: 1,
        rank: 1,
        title: 'Card details'
      })

      await expect(getCard(transaction, 'CF-1', ownerId)).resolves.toMatchObject({
        key: 'CF-1',
        title: 'Card details',
        projectId: createdProject.id,
        projectName: 'Confetti'
      })
      await expect(getCard(transaction, 'CF-1', otherOwnerId)).resolves.toBeUndefined()
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})
