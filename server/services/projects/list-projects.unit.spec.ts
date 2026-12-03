import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { listProjects } from './list-projects'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

test('lists only projects owned by the user in name order', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      const otherOwnerId = randomUUID()

      await transaction.insert(user).values([
        { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
        { id: otherOwnerId, name: 'Other owner', email: `${otherOwnerId}@example.com` }
      ])
      await transaction.insert(project).values([
        { ownerId, name: 'Zulu', prefix: 'ZU' },
        { ownerId: otherOwnerId, name: 'Hidden', prefix: 'HI' },
        { ownerId, name: 'Alpha', prefix: 'AL' }
      ])

      const projects = await listProjects(transaction, ownerId)

      expect(projects.map(project => project.name)).toEqual(['Alpha', 'Zulu'])
      expect(projects.every(project => project.ownerId === ownerId)).toBe(true)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})
