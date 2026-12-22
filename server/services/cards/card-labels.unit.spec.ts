import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { cardLabel } from '#server/database/schema/label'
import { project } from '#server/database/schema/project'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createLabel, updateLabel } from '../projects/labels'
import { createDefaultSections } from '../projects/sections'
import { ArchivedLabelError, LabelNotFoundError, setCardLabel } from './card-labels'
import { getCard } from './get-card'
import { CardNotFoundError } from './update-card'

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
  const projects = await transaction.insert(project).values([
    { ownerId, name: 'Labels', prefix: uniquePrefix() },
    { ownerId, name: 'Elsewhere', prefix: uniquePrefix() }
  ]).returning()
  await syncProjectOwners(transaction)
  const [own, elsewhere] = projects as [typeof projects[0], typeof projects[0]]
  await createDefaultSections(transaction, own.id)
  await transaction.insert(card).values({ projectId: own.id, number: 1, rank: 1, title: 'Card' })
  const db = transaction as never
  const bug = (await createLabel(db, ownerId, own.id, { name: 'bug', color: 'red' }))!
  const docs = (await createLabel(db, ownerId, own.id, { name: 'Docs' }))!
  const foreign = (await createLabel(db, ownerId, elsewhere.id, { name: 'Foreign' }))!
  return { ownerId, otherId, projectId: own.id, key: `${own.prefix}-1`, bug, docs, foreign }
}

const cardEvents = (transaction: DatabaseTransaction, projectId: string) =>
  transaction.select({ type: domainEvent.type, payload: domainEvent.payload }).from(domainEvent)
    .where(and(eq(domainEvent.projectId, projectId), eq(domainEvent.aggregateType, 'card')))

test('adds several labels, lists them by name and writes card.label.added once per label', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, bug, docs } = await seed(transaction)

    await setCardLabel(transaction as never, ownerId, key, docs.id, true)
    await setCardLabel(transaction as never, ownerId, key, bug.id, true)
    const again = await setCardLabel(transaction as never, ownerId, key, bug.id, true)

    expect(again.labels).toEqual([
      { id: bug.id, name: 'bug', color: 'red', archived: false },
      { id: docs.id, name: 'Docs', color: 'slate', archived: false }
    ])
    expect(await cardEvents(transaction, projectId)).toEqual([
      { type: 'card.label.added', payload: { key, labelId: docs.id } },
      { type: 'card.label.added', payload: { key, labelId: bug.id } }
    ])
  })
})

test('removes a label once and treats removing a missing one as done', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, bug, docs } = await seed(transaction)
    await setCardLabel(transaction as never, ownerId, key, bug.id, true)
    await setCardLabel(transaction as never, ownerId, key, docs.id, true)

    await setCardLabel(transaction as never, ownerId, key, bug.id, false)
    const result = await setCardLabel(transaction as never, ownerId, key, bug.id, false)

    expect(result.labels.map(({ id }) => id)).toEqual([docs.id])
    expect(await cardEvents(transaction, projectId)).toEqual([
      { type: 'card.label.added', payload: { key, labelId: bug.id } },
      { type: 'card.label.added', payload: { key, labelId: docs.id } },
      { type: 'card.label.removed', payload: { key, labelId: bug.id } }
    ])
  })
})

test('refuses an archived label but keeps and reports one archived after assignment', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, bug, docs } = await seed(transaction)
    await setCardLabel(transaction as never, ownerId, key, bug.id, true)
    await updateLabel(transaction as never, ownerId, projectId, bug.id, { archived: true })
    await updateLabel(transaction as never, ownerId, projectId, docs.id, { archived: true })

    await expect(setCardLabel(transaction as never, ownerId, key, docs.id, true)).rejects.toBeInstanceOf(ArchivedLabelError)

    expect((await getCard(transaction, key, ownerId))!.labels).toEqual([{ id: bug.id, name: 'bug', color: 'red', archived: true }])
    expect(await transaction.select().from(cardLabel).where(eq(cardLabel.labelId, docs.id))).toEqual([])
  })
})

test('hides labels of another project and cards of another owner', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, projectId, key, bug, foreign } = await seed(transaction)

    await expect(setCardLabel(transaction as never, ownerId, key, foreign.id, true)).rejects.toBeInstanceOf(LabelNotFoundError)
    await expect(setCardLabel(transaction as never, ownerId, key, randomUUID(), false)).rejects.toBeInstanceOf(LabelNotFoundError)
    await expect(setCardLabel(transaction as never, otherId, key, bug.id, true)).rejects.toBeInstanceOf(CardNotFoundError)

    expect(await transaction.select().from(cardLabel).where(eq(cardLabel.projectId, projectId))).toEqual([])
    expect(await cardEvents(transaction, projectId)).toEqual([])
  })
})
