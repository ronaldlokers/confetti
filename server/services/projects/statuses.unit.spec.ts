import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { createDefaultSections } from './sections'
import { listStatuses } from './list-statuses'
import { createStatus, deleteStatus, reorderStatuses, StatusNameConflictError, StatusRuleError, updateStatus } from './statuses'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl || new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('Status tests require the isolated confetti_test database')
}
const database = createDatabase(databaseUrl)
afterAll(() => database.$client.end())

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

// Runs `body` with a project and its owner, rolled back afterwards. The services open a savepoint inside it.
async function withProject(body: (tx: Transaction, ids: { actorId: string, projectId: string }) => Promise<void>) {
  await expect(database.transaction(async (tx) => {
    const actorId = randomUUID()
    await tx.insert(user).values({ id: actorId, name: 'Owner', email: `${actorId}@example.com` })
    const [created] = await tx.insert(project).values({ ownerId: actorId, name: 'Confetti', prefix: 'MS' }).returning()
    await syncProjectOwners(tx)
    await createDefaultSections(tx, created!.id)
    await body(tx, { actorId, projectId: created!.id })
    tx.rollback()
  })).rejects.toBeInstanceOf(TransactionRollbackError)
}

const statusIds = async (tx: Transaction, actorId: string, projectId: string) => (await listStatuses(tx, projectId, actorId))!

test('creates a status last, refuses a duplicate name ignoring case, and is the owner\'s only', async () => {
  await withProject(async (tx, { actorId, projectId }) => {
    const created = await createStatus(tx, actorId, projectId, { name: ' Review ', category: 'in_progress' })
    expect(created).toMatchObject({ name: 'Review', category: 'in_progress', position: 4, cardCount: 0 })
    await expect(createStatus(tx, actorId, projectId, { name: 'review', category: 'todo' })).rejects.toBeInstanceOf(StatusNameConflictError)
    expect(await createStatus(tx, 'someone-else', projectId, { name: 'Other', category: 'todo' })).toBeUndefined()
  })
})

test('renames and recategorises, writing one card event per card that changes category', async () => {
  await withProject(async (tx, { actorId, projectId }) => {
    const [, inProgress] = await statusIds(tx, actorId, projectId)
    const [issue] = await tx.insert(card).values({ projectId, number: 1, rank: 1, title: 'Work', statusId: inProgress!.id }).returning()

    expect(await updateStatus(tx, actorId, projectId, inProgress!.id, { name: 'Doing' })).toMatchObject({ name: 'Doing', cardCount: 1 })
    expect(await tx.select().from(domainEvent).where(eq(domainEvent.aggregateId, issue!.id))).toHaveLength(0)

    await updateStatus(tx, actorId, projectId, inProgress!.id, { category: 'done' })
    const events = await tx.select().from(domainEvent).where(eq(domainEvent.aggregateId, issue!.id))
    expect(events).toHaveLength(1)
    expect(events[0]!.payload).toMatchObject({
      key: 'MS-1',
      previous: { status: 'in_progress', statusName: 'Doing' },
      changes: { status: 'done', statusName: 'Doing' }
    })

    await expect(updateStatus(tx, actorId, projectId, inProgress!.id, { name: 'to do' })).rejects.toBeInstanceOf(StatusNameConflictError)
    expect(await updateStatus(tx, actorId, projectId, randomUUID(), { name: 'Nope' })).toBeUndefined()
  })
})

test('blocks removing the last to do or done status, by category change or delete', async () => {
  await withProject(async (tx, { actorId, projectId }) => {
    const [todo, , done] = await statusIds(tx, actorId, projectId)
    await expect(updateStatus(tx, actorId, projectId, todo!.id, { category: 'in_progress' })).rejects.toBeInstanceOf(StatusRuleError)
    await expect(deleteStatus(tx, actorId, projectId, done!.id)).rejects.toBeInstanceOf(StatusRuleError)

    await createStatus(tx, actorId, projectId, { name: 'Later', category: 'todo' })
    expect(await updateStatus(tx, actorId, projectId, todo!.id, { category: 'in_progress' })).toMatchObject({ category: 'in_progress' })
  })
})

test('deleting a status in use needs a target, moves the cards and writes an event per card', async () => {
  await withProject(async (tx, { actorId, projectId }) => {
    const [, inProgress, done] = await statusIds(tx, actorId, projectId)
    const [issue] = await tx.insert(card).values({ projectId, number: 1, rank: 1, title: 'Work', statusId: inProgress!.id }).returning()

    await expect(deleteStatus(tx, actorId, projectId, inProgress!.id)).rejects.toBeInstanceOf(StatusRuleError)
    await expect(deleteStatus(tx, actorId, projectId, inProgress!.id, inProgress!.id)).rejects.toBeInstanceOf(StatusRuleError)

    expect(await deleteStatus(tx, actorId, projectId, inProgress!.id, done!.id)).toBe(true)
    const [moved] = await tx.select().from(card).where(eq(card.id, issue!.id))
    expect(moved!.statusId).toBe(done!.id)
    const remaining = await statusIds(tx, actorId, projectId)
    expect(remaining.map(status => [status.name, status.position])).toEqual([['To Do', 1], ['Done', 2]])
    const events = await tx.select().from(domainEvent).where(eq(domainEvent.aggregateId, issue!.id))
    expect(events).toHaveLength(1)
    expect(events[0]!.payload).toMatchObject({ changes: { status: 'done', statusId: done!.id, statusName: 'Done' } })
  })
})

test('deleting an unused status needs no target', async () => {
  await withProject(async (tx, { actorId, projectId }) => {
    const created = await createStatus(tx, actorId, projectId, { name: 'QA', category: 'in_progress' })
    expect(await deleteStatus(tx, actorId, projectId, created!.id)).toBe(true)
    expect(await deleteStatus(tx, actorId, projectId, created!.id)).toBeUndefined()
  })
})

test('reorders statuses and refuses a list that is not every status once', async () => {
  await withProject(async (tx, { actorId, projectId }) => {
    const [todo, inProgress, done] = await statusIds(tx, actorId, projectId)
    expect(await reorderStatuses(tx, actorId, projectId, [done!.id, todo!.id, inProgress!.id])).toBe(true)
    expect((await statusIds(tx, actorId, projectId)).map(status => status.name)).toEqual(['Done', 'To Do', 'In Progress'])
    await expect(reorderStatuses(tx, actorId, projectId, [todo!.id, todo!.id, done!.id])).rejects.toBeInstanceOf(StatusRuleError)
    await expect(reorderStatuses(tx, actorId, projectId, [todo!.id])).rejects.toBeInstanceOf(StatusRuleError)
    expect(await reorderStatuses(tx, 'someone-else', projectId, [])).toBeUndefined()
  })
})
