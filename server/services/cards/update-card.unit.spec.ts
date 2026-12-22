import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { InvalidEstimateError, InvalidIssueKindError, InvalidPriorityError, updateCard } from './update-card'
import { createDefaultSections } from '#server/services/projects/sections'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl || new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('Card update tests require the isolated confetti_test database')
}
const database = createDatabase(databaseUrl)
afterAll(() => database.$client.end())

test('records persisted before and after values only for fields that change', async () => {
  await expect(database.transaction(async (tx) => {
    const actorId = randomUUID()
    await tx.insert(user).values({ id: actorId, name: 'Owner', email: `${actorId}@example.com` })
    const [ownedProject] = await tx.insert(project).values({ ownerId: actorId, name: 'Confetti', prefix: 'AU' }).returning()
    await syncProjectOwners(tx)
    await createDefaultSections(tx, ownedProject!.id)
    const [issue] = await tx.insert(card).values({ projectId: ownedProject!.id, number: 1, rank: 1, title: 'Original', description: 'Details' }).returning()
    await updateCard(tx, actorId, 'AU-1', { title: ' Edited ', description: '', status: 'todo' })
    await updateCard(tx, actorId, 'AU-1', { title: 'Edited', description: null })

    const events = await tx.select().from(domainEvent).where(eq(domainEvent.aggregateId, issue!.id))
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'card.updated', version: 1, actorId, projectId: ownedProject!.id, aggregateType: 'card' })
    expect(events[0]?.payload).toEqual({
      key: 'AU-1',
      previous: { title: 'Original', description: 'Details' },
      changes: { title: 'Edited', description: null }
    })
    await tx.insert(card).values([
      { projectId: ownedProject!.id, number: 2, rank: 2, title: 'Epic', type: 'epic' },
      { projectId: ownedProject!.id, number: 3, rank: 3, title: 'Task', type: 'task', parentCardId: issue!.id }
    ])
    for (const key of ['AU-1', 'AU-2', 'AU-3']) {
      expect(await updateCard(tx, actorId, key, { dueDate: '2028-02-29' })).toMatchObject({ dueDate: '2028-02-29' })
      expect(await updateCard(tx, actorId, key, { dueDate: null })).toMatchObject({ dueDate: null })
    }
    for (const key of ['AU-2', 'AU-3']) {
      await expect(updateCard(tx, actorId, key, { estimate: 1 })).rejects.toBeInstanceOf(InvalidEstimateError)
      await expect(updateCard(tx, actorId, key, { issueKind: 'bug' })).rejects.toBeInstanceOf(InvalidIssueKindError)
    }
    await expect(updateCard(tx, actorId, 'AU-2', { priority: 'high' })).rejects.toBeInstanceOf(InvalidPriorityError)
    expect(await updateCard(tx, actorId, 'AU-3', { priority: 'low' })).toMatchObject({ priority: 'low' })
    expect(await updateCard(tx, actorId, 'AU-3', { priority: null })).toMatchObject({ priority: null })
    tx.rollback()
  })).rejects.toBeInstanceOf(TransactionRollbackError)
})
