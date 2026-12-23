import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardAssignee } from '#server/database/schema/card-assignee'
import { cardLabel, label } from '#server/database/schema/label'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { listBacklogCards } from './list-backlog-cards'
import { listBoardCards } from './list-board-cards'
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
      await syncProjectOwners(transaction)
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
          statusId: await statusIdOf(transaction, ownedProject.id, 'done')
        },
        {
          projectId: ownedProject.id,
          number: 4,
          rank: 4,
          title: 'Refined in progress',
          backlogSection: 'refined',
          statusId: await statusIdOf(transaction, ownedProject.id, 'in_progress')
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

test('returns each card\'s labels, and with labels only the cards carrying any of them', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF' }).returning()
      await syncProjectOwners(transaction)
      const projectId = created!.id
      await createDefaultSections(transaction, projectId)
      const [one, two] = await transaction.insert(card).values([1, 2, 3].map(number => ({
        projectId, number, rank: number, title: `Card ${number}`, backlogSection: 'inbox' as const
      }))).returning()
      const [ui, old] = await transaction.insert(label).values([
        { projectId, name: 'ui', color: 'teal' },
        { projectId, name: 'old', color: 'slate', archivedAt: new Date() }
      ]).returning()
      await transaction.insert(cardLabel).values([
        { projectId, cardId: one!.id, labelId: ui!.id },
        { projectId, cardId: two!.id, labelId: old!.id }
      ])

      expect((await listBacklogCards(transaction, projectId, ownerId))!.map(item => [item.key, item.labels])).toEqual([
        ['CF-1', [{ id: ui!.id, name: 'ui', color: 'teal', archived: false }]],
        ['CF-2', [{ id: old!.id, name: 'old', color: 'slate', archived: true }]],
        ['CF-3', []]
      ])
      expect((await listBacklogCards(transaction, projectId, ownerId, { label: [ui!.id, old!.id] }))!.map(item => item.key))
        .toEqual(['CF-1', 'CF-2'])
      expect((await listBacklogCards(transaction, projectId, ownerId, { label: [old!.id] }))!.map(item => item.key)).toEqual(['CF-2'])
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})

test('with assignees, keeps the cards assigned to any of them, me being the caller and unassigned the cards with nobody', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      const otherId = randomUUID()
      await transaction.insert(user).values([
        { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
        { id: otherId, name: 'Other', email: `${otherId}@example.com` }
      ])
      const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF' }).returning()
      await syncProjectOwners(transaction)
      const projectId = created!.id
      await transaction.insert(projectMember).values({ projectId, userId: otherId, role: 'member' })
      await createDefaultSections(transaction, projectId)
      // CF-1 (owner), CF-2 (other), CF-3 (owner and other), CF-4 (nobody).
      const cards = await transaction.insert(card).values([1, 2, 3, 4].map(number => ({
        projectId, number, rank: number, title: `Card ${number}`, backlogSection: 'inbox' as const
      }))).returning()
      await transaction.insert(cardAssignee).values([
        { projectId, cardId: cards[0]!.id, userId: ownerId },
        { projectId, cardId: cards[1]!.id, userId: otherId },
        { projectId, cardId: cards[2]!.id, userId: ownerId },
        { projectId, cardId: cards[2]!.id, userId: otherId }
      ])
      const keys = async (filters: Parameters<typeof listBacklogCards>[3]) =>
        (await listBacklogCards(transaction, projectId, ownerId, filters))!.map(item => item.key)

      expect(await keys({ assignee: [otherId] })).toEqual(['CF-2', 'CF-3'])
      expect(await keys({ assignee: ['me'] })).toEqual(['CF-1', 'CF-3'])
      expect(await keys({ assignee: ['unassigned'] })).toEqual(['CF-4'])
      expect(await keys({ assignee: ['unassigned', 'me'] })).toEqual(['CF-1', 'CF-3', 'CF-4'])
      expect(await keys({ assignee: [randomUUID()] })).toEqual([])
      expect(await keys({ assignee: [] })).toEqual(['CF-1', 'CF-2', 'CF-3', 'CF-4'])
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})

test('with epics and statuses, keeps the cards in any of the epics and with any of the statuses, both at once', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF' }).returning()
      await syncProjectOwners(transaction)
      const projectId = created!.id
      await createDefaultSections(transaction, projectId)
      const [sprints, labels] = await transaction.insert(card).values([10, 11].map(number => ({
        projectId, number, rank: number, title: `Epic ${number}`, type: 'epic' as const, backlogSection: 'inbox' as const
      }))).returning()
      // CF-1 (Sprints, todo), CF-2 (Sprints, in progress), CF-3 (Labels, todo), CF-4 (no epic, todo).
      const inProgressId = await statusIdOf(transaction, projectId, 'in_progress')
      await transaction.insert(card).values([sprints, sprints, labels, undefined].map((epic, index) => ({
        projectId, number: index + 1, rank: index + 1, title: `Card ${index + 1}`, backlogSection: 'inbox' as const,
        epicId: epic?.id, ...(index === 1 ? { statusId: inProgressId } : {})
      })))
      const keys = async (filters: Parameters<typeof listBacklogCards>[3]) =>
        (await listBacklogCards(transaction, projectId, ownerId, filters))!.map(item => item.key)

      expect(await keys({ epic: ['CF-10'] })).toEqual(['CF-1', 'CF-2'])
      expect(await keys({ epic: ['CF-10', 'CF-11'] })).toEqual(['CF-1', 'CF-2', 'CF-3'])
      expect(await keys({ status: ['in_progress'] })).toEqual(['CF-2'])
      expect(await keys({ epic: ['CF-10'], status: ['todo'] })).toEqual(['CF-1'])
      // An epic key of another project matches nothing, rather than being no filter.
      expect(await keys({ epic: ['XY-10'] })).toEqual([])
      expect(await keys({ epic: [], status: [] })).toEqual(['CF-1', 'CF-2', 'CF-3', 'CF-4'])
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})
