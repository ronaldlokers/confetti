import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { asc, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { createTask } from './create-task'
import { deleteTask } from './delete-task'
import { moveTask } from './move-task'

const databaseUrl = env.NUXT_DATABASE_URL
if (!databaseUrl) throw new Error('NUXT_DATABASE_URL is required to run database tests')
const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => database.$client.end())

test('creates, reorders, and deletes authorized child task cards', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [createdProject] = await transaction.insert(project).values({
        ownerId,
        name: 'Confetti',
        prefix: `TS${Math.floor(Math.random() * 100000)}`
      }).returning({ id: project.id, prefix: project.prefix })
      if (!createdProject) throw new Error('Project was not returned')
      const [parent] = await transaction.insert(card).values({
        projectId: createdProject.id,
        number: 1,
        rank: 1,
        title: 'Parent'
      }).returning()
      if (!parent) throw new Error('Parent was not returned')

      const first = await createTask(transaction, ownerId, `${createdProject.prefix}-1`, { title: 'First task' })
      const [otherIssue] = await transaction.insert(card).values({
        projectId: createdProject.id,
        number: first.number + 1,
        rank: first.rank + 1,
        title: 'Other issue'
      }).returning()
      if (!otherIssue) throw new Error('Other issue was not returned')
      const second = await createTask(transaction, ownerId, `${createdProject.prefix}-1`, { title: 'Second task' })
      const moved = await moveTask(transaction, ownerId, second.key, { beforeTaskKey: first.key })
      expect(moved.rank).toBe(first.rank)
      const ordered = await transaction.select({ number: card.number, rank: card.rank })
        .from(card)
        .where(eq(card.projectId, createdProject.id))
        .orderBy(asc(card.rank))

      expect(ordered).toEqual([
        { number: parent.number, rank: parent.rank },
        { number: second.number, rank: first.rank },
        { number: otherIssue.number, rank: otherIssue.rank },
        { number: first.number, rank: second.rank }
      ])
      await deleteTask(transaction, ownerId, first.key)
      expect(await transaction.select({ id: card.id }).from(card).where(eq(card.id, first.id))).toHaveLength(0)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
})
