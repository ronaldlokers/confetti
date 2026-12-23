import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { listProjects } from './list-projects'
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
      await syncProjectOwners(transaction)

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

test('lists projects shared with the user, each with the user\'s own role', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()
      const viewerId = randomUUID()

      await transaction.insert(user).values([
        { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
        { id: viewerId, name: 'Viewer', email: `${viewerId}@example.com` }
      ])
      const [shared] = await transaction.insert(project).values([
        { ownerId, name: 'Shared', prefix: 'SH' },
        { ownerId, name: 'Private', prefix: 'PR' }
      ]).returning()
      await syncProjectOwners(transaction)
      await transaction.insert(projectMember).values({ projectId: shared!.id, userId: viewerId, role: 'viewer' })

      expect((await listProjects(transaction, viewerId)).map(({ name, role }) => ({ name, role }))).toEqual([{ name: 'Shared', role: 'viewer' }])
      expect((await listProjects(transaction, ownerId)).map(({ name, role }) => ({ name, role }))).toEqual([
        { name: 'Private', role: 'owner' },
        { name: 'Shared', role: 'owner' }
      ])
      // Each project carries its owner's name, for "shared by".
      expect((await listProjects(transaction, viewerId)).map(({ ownerName }) => ownerName)).toEqual(['Owner'])
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})

test('summarises issues, epics and the in-progress issue per project', async () => {
  try {
    await database.transaction(async (transaction: DatabaseTransaction) => {
      const ownerId = randomUUID()

      await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [busy, empty] = await transaction.insert(project).values([
        { ownerId, name: 'Busy', prefix: 'BU', updatedAt: new Date('2026-12-01T00:00:00Z') },
        { ownerId, name: 'Empty', prefix: 'EM', updatedAt: new Date('2026-12-02T00:00:00Z') }
      ]).returning()
      await syncProjectOwners(transaction)
      await createDefaultSections(transaction, busy!.id)
      await createDefaultSections(transaction, empty!.id)
      const projectId = busy!.id
      const statusIds = { todo: await statusIdOf(transaction, projectId, 'todo'), in_progress: await statusIdOf(transaction, projectId, 'in_progress'), done: await statusIdOf(transaction, projectId, 'done') }
      const cards = [
        { type: 'issue', status: 'todo', title: 'Todo', updatedAt: new Date('2026-12-03T00:00:00Z') },
        { type: 'issue', status: 'in_progress', title: 'Older work', updatedAt: new Date('2026-12-04T00:00:00Z') },
        { type: 'issue', status: 'in_progress', title: 'Newest work', updatedAt: new Date('2026-12-06T00:00:00Z') },
        { type: 'issue', status: 'done', title: 'Done', updatedAt: new Date('2026-12-05T00:00:00Z') },
        { type: 'issue', status: 'done', title: 'Also done', updatedAt: new Date('2026-12-05T01:00:00Z') },
        { type: 'epic', status: 'in_progress', title: 'Epic', updatedAt: new Date('2026-12-07T00:00:00Z') }
      ] as const

      await transaction.insert(card).values(cards.map(({ status, ...values }, index) => ({
        ...values, statusId: statusIds[status], projectId, number: index + 1, rank: index + 1
      })))

      const projects = await listProjects(transaction, ownerId)

      expect(projects.map(({ name, openIssues, inProgressIssues, doneIssues, epics, inProgressCard, lastActivityAt }) => ({
        name, openIssues, inProgressIssues, doneIssues, epics, inProgressCard, lastActivityAt: lastActivityAt.toISOString()
      }))).toEqual([
        {
          name: 'Busy',
          openIssues: 3,
          inProgressIssues: 2,
          doneIssues: 2,
          epics: 1,
          inProgressCard: { key: 'BU-3', title: 'Newest work' },
          lastActivityAt: '2026-12-07T00:00:00.000Z'
        },
        {
          name: 'Empty',
          openIssues: 0,
          inProgressIssues: 0,
          doneIssues: 0,
          epics: 0,
          inProgressCard: null,
          lastActivityAt: empty!.updatedAt.toISOString()
        }
      ])
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})
