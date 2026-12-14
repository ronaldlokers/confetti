import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { listBacklogCards } from './list-backlog-cards'
import { listBoardCards } from './list-board-cards'
import { createDefaultSections } from '#server/services/projects/sections'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

test('lists unfinished cards for an owned project in global rank order', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      const otherOwnerId = randomUUID()

      await transaction.insert(user).values([
        { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
        { id: otherOwnerId, name: 'Other owner', email: `${otherOwnerId}@example.com` }
      ])
      const [ownedProject, emptyProject] = await transaction
        .insert(project)
        .values([
          { ownerId, name: 'Confetti', prefix: 'CF' },
          { ownerId, name: 'Empty', prefix: 'EM' }
        ])
        .returning({ id: project.id, prefix: project.prefix })
      await createDefaultSections(transaction, ownedProject!.id)
      await createDefaultSections(transaction, emptyProject!.id)

      if (!ownedProject || !emptyProject) {
        throw new Error('Projects were not returned after creation')
      }

      await transaction.insert(card).values([
        {
          projectId: ownedProject.id,
          number: 1,
          rank: 3,
          title: 'Ready later',
          backlogSection: 'ready'
        },
        {
          projectId: ownedProject.id,
          number: 2,
          rank: 1,
          title: 'Inbox first',
          backlogSection: 'inbox'
        },
        {
          projectId: ownedProject.id,
          number: 3,
          rank: 2,
          title: 'Completed',
          backlogSection: 'ready',
          status: 'done'
        },
        {
          projectId: ownedProject.id,
          number: 4,
          rank: 4,
          title: 'Refined in progress',
          backlogSection: 'refined',
          status: 'in_progress'
        }
      ])

      const cards = await listBacklogCards(transaction, ownedProject.id, ownerId)

      expect(cards?.map(card => ({
        key: card.key,
        rank: card.rank,
        section: card.backlogSection,
        status: card.status
      }))).toEqual([
        { key: 'CF-2', rank: 1, section: 'inbox', status: 'todo' },
        { key: 'CF-1', rank: 3, section: 'ready', status: 'todo' },
        { key: 'CF-4', rank: 4, section: 'refined', status: 'in_progress' }
      ])
      await expect(listBacklogCards(transaction, emptyProject.id, ownerId))
        .resolves.toEqual([])
      await expect(listBacklogCards(transaction, ownedProject.id, otherOwnerId))
        .resolves.toBeUndefined()

      const boardCards = await listBoardCards(transaction, ownedProject.id, ownerId, 'all')
      expect(boardCards?.map(card => ({ key: card.key, status: card.status }))).toEqual([
        { key: 'CF-3', status: 'done' },
        { key: 'CF-1', status: 'todo' }
      ])
      await expect(listBoardCards(transaction, ownedProject.id, otherOwnerId))
        .resolves.toBeUndefined()
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})
