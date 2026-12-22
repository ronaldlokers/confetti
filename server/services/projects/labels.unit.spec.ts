import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { cardLabel, label } from '#server/database/schema/label'
import { project } from '#server/database/schema/project'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createLabel, LabelNameConflictError, listLabels, updateLabel } from './labels'
import { createDefaultSections } from './sections'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

async function inRollbackTransaction(assertions: (transaction: DatabaseTransaction) => Promise<void>) {
  try {
    await database.transaction(async (transaction) => {
      await assertions(transaction)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
  throw new Error('Test transaction was not rolled back')
}

async function seed(transaction: DatabaseTransaction) {
  const ownerId = randomUUID()
  const otherId = randomUUID()
  await transaction.insert(user).values([
    { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
    { id: otherId, name: 'Other', email: `${otherId}@example.com` }
  ])
  const [created] = await transaction.insert(project).values({ ownerId, name: 'Labels', prefix: uniquePrefix() }).returning()
  await syncProjectOwners(transaction)
  return { ownerId, otherId, projectId: created!.id }
}

const events = (transaction: DatabaseTransaction, projectId: string) =>
  transaction.select({ type: domainEvent.type, aggregateId: domainEvent.aggregateId, payload: domainEvent.payload })
    .from(domainEvent).where(eq(domainEvent.projectId, projectId))

test('creates a trimmed label, slate by default, and writes label.created', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)

    const created = await createLabel(transaction as never, ownerId, projectId, { name: ' Bug ' })

    expect(created).toEqual({ id: expect.any(String), name: 'Bug', color: 'slate', archived: false, cardCount: 0 })
    expect(await events(transaction, projectId)).toEqual([
      { type: 'label.created', aggregateId: created!.id, payload: { name: 'Bug', color: 'slate' } }
    ])
  })
})

test('refuses a name the project already has, ignoring case, on create and on rename', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    await createLabel(transaction as never, ownerId, projectId, { name: 'Bug' })
    const other = await createLabel(transaction as never, ownerId, projectId, { name: 'Docs' })

    await expect(createLabel(transaction as never, ownerId, projectId, { name: 'BUG' })).rejects.toBeInstanceOf(LabelNameConflictError)
    await expect(updateLabel(transaction as never, ownerId, projectId, other!.id, { name: 'bug' })).rejects.toBeInstanceOf(LabelNameConflictError)

    expect((await events(transaction, projectId)).map(event => event.type)).toEqual(['label.created', 'label.created'])
  })
})

test('lists labels by name with card counts and leaves archived ones out unless asked', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const bug = await createLabel(transaction as never, ownerId, projectId, { name: 'bug', color: 'red' })
    const docs = await createLabel(transaction as never, ownerId, projectId, { name: 'Docs' })
    const old = await createLabel(transaction as never, ownerId, projectId, { name: 'Old' })
    await createDefaultSections(transaction, projectId)
    const cards = await transaction.insert(card)
      .values([1, 2].map(number => ({ projectId, number, rank: number, title: `Card ${number}` })))
      .returning({ id: card.id })
    await transaction.insert(cardLabel).values([
      ...cards.map(({ id }) => ({ projectId, cardId: id, labelId: bug!.id })),
      { projectId, cardId: cards[0]!.id, labelId: old!.id }
    ])
    await updateLabel(transaction as never, ownerId, projectId, old!.id, { archived: true })

    expect(await listLabels(transaction, projectId, ownerId)).toEqual([
      { id: bug!.id, name: 'bug', color: 'red', archived: false, cardCount: 2 },
      { id: docs!.id, name: 'Docs', color: 'slate', archived: false, cardCount: 0 }
    ])
    expect((await listLabels(transaction, projectId, ownerId, true))?.map(item => [item.name, item.archived, item.cardCount])).toEqual([
      ['bug', false, 2], ['Docs', false, 0], ['Old', true, 1]
    ])
  })
})

test('renames and recolours with one label.updated holding the changes and their previous values', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const created = await createLabel(transaction as never, ownerId, projectId, { name: 'Bug' })

    const updated = await updateLabel(transaction as never, ownerId, projectId, created!.id, { name: ' Defect ', color: 'red' })

    expect(updated).toEqual({ id: created!.id, name: 'Defect', color: 'red', archived: false, cardCount: 0 })
    expect((await events(transaction, projectId)).find(event => event.type === 'label.updated')).toEqual({
      type: 'label.updated',
      aggregateId: created!.id,
      payload: { name: 'Defect', changes: { name: 'Defect', color: 'red' }, previous: { name: 'Bug', color: 'slate' } }
    })
  })
})

test('archives and restores once each: repeating either changes nothing and writes no event', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const created = await createLabel(transaction as never, ownerId, projectId, { name: 'Bug' })

    for (const archived of [true, true, false, false]) {
      await expect(updateLabel(transaction as never, ownerId, projectId, created!.id, { archived })).resolves.toMatchObject({ archived })
    }
    await updateLabel(transaction as never, ownerId, projectId, created!.id, { name: 'Bug', color: 'slate' })

    // Events of one transaction can share a timestamp, so compare them unordered.
    expect((await events(transaction, projectId)).map(event => event.type).sort()).toEqual(['label.archived', 'label.created', 'label.restored'])
  })
})

test('hides another owner\'s project and labels from other projects', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, projectId } = await seed(transaction)
    const created = await createLabel(transaction as never, ownerId, projectId, { name: 'Bug' })
    const [otherProject] = await transaction.insert(project).values({ ownerId, name: 'Other', prefix: uniquePrefix() }).returning()
    await syncProjectOwners(transaction)

    await expect(listLabels(transaction, projectId, otherId)).resolves.toBeUndefined()
    await expect(createLabel(transaction as never, otherId, projectId, { name: 'Mine' })).resolves.toBeUndefined()
    await expect(updateLabel(transaction as never, otherId, projectId, created!.id, { name: 'Mine' })).resolves.toBeUndefined()
    await expect(updateLabel(transaction as never, ownerId, otherProject!.id, created!.id, { name: 'Mine' })).resolves.toBeUndefined()

    expect(await transaction.select({ name: label.name }).from(label).where(eq(label.projectId, projectId))).toEqual([{ name: 'Bug' }])
    expect(await events(transaction, projectId)).toHaveLength(1)
  })
})
