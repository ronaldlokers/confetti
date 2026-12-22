import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectStatus } from '#server/database/schema/project-status'
import { StatusNotFoundError } from '#server/services/cards/card-status'
import { updateCard } from '#server/services/cards/update-card'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { createDefaultSections } from './sections'
import { listProjects } from './list-projects'
import { listStatuses } from './list-statuses'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl || new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('Status tests require the isolated confetti_test database')
}
const database = createDatabase(databaseUrl)
afterAll(() => database.$client.end())

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

// Runs `body` with a project and its owner, rolled back afterwards.
async function withProject(body: (tx: Transaction, ids: { actorId: string, projectId: string }) => Promise<void>) {
  await expect(database.transaction(async (tx) => {
    const actorId = randomUUID()
    await tx.insert(user).values({ id: actorId, name: 'Owner', email: `${actorId}@example.com` })
    const [created] = await tx.insert(project).values({ ownerId: actorId, name: 'Confetti', prefix: 'ST' }).returning()
    await syncProjectOwners(tx)
    await createDefaultSections(tx, created!.id)
    await body(tx, { actorId, projectId: created!.id })
    tx.rollback()
  })).rejects.toBeInstanceOf(TransactionRollbackError)
}

test('a new project starts with To Do, In Progress and Done, and a new card starts in To Do', async () => {
  await withProject(async (tx, { actorId, projectId }) => {
    expect(await listStatuses(tx, projectId, actorId)).toMatchObject([
      { name: 'To Do', category: 'todo', position: 1 },
      { name: 'In Progress', category: 'in_progress', position: 2 },
      { name: 'Done', category: 'done', position: 3 }
    ])
    const [created] = await tx.insert(card).values({ projectId, number: 1, rank: 1, title: 'New' }).returning()
    const [todo] = await tx.select().from(projectStatus).where(eq(projectStatus.id, created!.statusId))
    expect(todo).toMatchObject({ name: 'To Do', category: 'todo' })
  })
})

test('only the owner lists a project\'s statuses', async () => {
  await withProject(async (tx, { projectId }) => {
    expect(await listStatuses(tx, projectId, 'someone-else')).toBeUndefined()
  })
})

test('a card cannot hold a status of another project', async () => {
  await withProject(async (tx, { actorId, projectId }) => {
    const [other] = await tx.insert(project).values({ ownerId: actorId, name: 'Other', prefix: 'OT' }).returning()
    await syncProjectOwners(tx)
    const [foreign] = await tx.select().from(projectStatus).where(eq(projectStatus.projectId, other!.id)).limit(1)
    // Savepoint, so the failed insert does not abort the surrounding transaction.
    await expect(tx.transaction(tx2 => tx2.insert(card).values({ projectId, number: 1, rank: 1, title: 'Bad', statusId: foreign!.id })))
      .rejects.toMatchObject({ cause: { constraint: 'card_project_id_status_id_fk' } })
  })
})

test('a status resolves by name or category, and counts and events follow the category', async () => {
  await withProject(async (tx, { actorId, projectId }) => {
    const [review] = await tx.insert(projectStatus).values({ projectId, name: 'Review', category: 'in_progress', position: 4 }).returning()
    const [issue] = await tx.insert(card).values({ projectId, number: 1, rank: 1, title: 'Work' }).returning()
    const countsOf = async () => (await listProjects(tx, actorId))[0]

    expect(await countsOf()).toMatchObject({ openIssues: 1, inProgressIssues: 0, doneIssues: 0 })

    // A custom status in the in progress category counts as in progress.
    const reviewed = await updateCard(tx, actorId, 'ST-1', { status: 'review' })
    expect(reviewed).toMatchObject({ status: 'in_progress', statusId: review!.id, statusName: 'Review' })
    expect(await countsOf()).toMatchObject({ openIssues: 1, inProgressIssues: 1, doneIssues: 0 })

    // A category picks the first status of that category.
    expect(await updateCard(tx, actorId, 'ST-1', { status: 'done' })).toMatchObject({ status: 'done', statusName: 'Done' })
    expect(await countsOf()).toMatchObject({ openIssues: 0, inProgressIssues: 0, doneIssues: 1 })

    await expect(updateCard(tx, actorId, 'ST-1', { status: 'Blocked' })).rejects.toBeInstanceOf(StatusNotFoundError)

    const events = await tx.select().from(domainEvent).where(eq(domainEvent.aggregateId, issue!.id)).orderBy(domainEvent.occurredAt)
    expect(events.map(event => (event.payload as { changes: unknown }).changes)).toEqual([
      { status: 'in_progress', statusId: review!.id, statusName: 'Review' },
      { status: 'done', statusId: expect.any(String), statusName: 'Done' }
    ])
  })
})

test('a project keeps at least one to do and one done status', async () => {
  await withProject(async (tx, { projectId }) => {
    const [todo] = await tx.select().from(projectStatus).where(and(eq(projectStatus.projectId, projectId), eq(projectStatus.category, 'todo')))
    const [done] = await tx.select().from(projectStatus).where(and(eq(projectStatus.projectId, projectId), eq(projectStatus.category, 'done')))
    // Savepoints, so each failed statement does not abort the surrounding transaction.
    await expect(tx.transaction(tx2 => tx2.update(projectStatus).set({ category: 'in_progress' }).where(eq(projectStatus.id, todo!.id))))
      .rejects.toMatchObject({ cause: { message: 'A project needs at least one todo status' } })
    await expect(tx.transaction(tx2 => tx2.delete(projectStatus).where(eq(projectStatus.id, done!.id))))
      .rejects.toMatchObject({ cause: { message: 'A project needs at least one done status' } })

    // With a second to do status, the first may change category.
    await tx.insert(projectStatus).values({ projectId, name: 'Later', category: 'todo', position: 4 })
    await tx.update(projectStatus).set({ category: 'in_progress' }).where(eq(projectStatus.id, todo!.id))
  })
})
