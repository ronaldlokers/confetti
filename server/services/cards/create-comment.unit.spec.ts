import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, asc, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardComment, cardCommentVersion } from '#server/database/schema/comment'
import { project } from '#server/database/schema/project'
import { COMMENT_BODY_MAX_LENGTH } from '#shared/constants/card'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createDefaultSections } from '../projects/sections'
import { createComment } from './create-comment'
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

// A savepoint, so a statement the database refuses leaves the test transaction usable.
const refused = (transaction: DatabaseTransaction, statement: (savepoint: DatabaseTransaction) => Promise<unknown>) =>
  expect(transaction.transaction(statement)).rejects.toThrow()

async function seed(transaction: DatabaseTransaction) {
  const ownerId = randomUUID()
  const otherId = randomUUID()
  await transaction.insert(user).values([
    { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
    { id: otherId, name: 'Other', email: `${otherId}@example.com` }
  ])
  const [own] = await transaction.insert(project).values({ ownerId, name: 'Comments', prefix: uniquePrefix() }).returning()
  await createDefaultSections(transaction, own!.id)
  const [created] = await transaction.insert(card)
    .values({ projectId: own!.id, number: 1, rank: 1, title: 'Card' })
    .returning({ id: card.id })
  return { ownerId, otherId, cardId: created!.id, key: `${own!.prefix}-1` }
}

test('creates a comment with its author, creation time and first version', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, cardId, key } = await seed(transaction)

    const comment = await createComment(transaction as never, ownerId, key, '**Looks** good')

    expect(comment).toMatchObject({
      cardId, authorId: ownerId, latestVersion: 1, deletedAt: null, deletedById: null,
      body: '**Looks** good', editorId: ownerId
    })
    expect(comment.createdAt).toBeInstanceOf(Date)
    expect(await transaction.select({ version: cardCommentVersion.version, body: cardCommentVersion.body })
      .from(cardCommentVersion).where(eq(cardCommentVersion.commentId, comment.id)))
      .toEqual([{ version: 1, body: '**Looks** good' }])
  })
})

test('refuses a card the actor does not own or that does not exist', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { otherId, ownerId, key } = await seed(transaction)

    await expect(createComment(transaction as never, otherId, key, 'Hi')).rejects.toThrow(CardNotFoundError)
    await expect(createComment(transaction as never, ownerId, `${key}9`, 'Hi')).rejects.toThrow(CardNotFoundError)
    await expect(createComment(transaction as never, ownerId, 'not a key', 'Hi')).rejects.toThrow(CardNotFoundError)
  })
})

test('accepts up to the maximum length and refuses blank or longer bodies, storing nothing', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, cardId, key } = await seed(transaction)

    await expect(createComment(transaction as never, ownerId, key, 'x'.repeat(COMMENT_BODY_MAX_LENGTH))).resolves.toBeDefined()
    await expect(createComment(transaction as never, ownerId, key, ' \n\t')).rejects.toThrow()
    await expect(createComment(transaction as never, ownerId, key, 'x'.repeat(COMMENT_BODY_MAX_LENGTH + 1))).rejects.toThrow()

    expect(await transaction.select().from(cardComment).where(eq(cardComment.cardId, cardId))).toHaveLength(1)
  })
})

test('appends versions, never overwrites them, and finds the latest through latest_version', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, key } = await seed(transaction)
    const comment = await createComment(transaction as never, ownerId, key, 'First')

    await transaction.insert(cardCommentVersion).values({ commentId: comment.id, version: 2, body: 'Second', editorId: otherId })
    await transaction.update(cardComment).set({ latestVersion: 2 }).where(eq(cardComment.id, comment.id))

    await refused(transaction, savepoint => savepoint.update(cardCommentVersion).set({ body: 'Overwritten' })
      .where(eq(cardCommentVersion.commentId, comment.id)))
    await refused(transaction, savepoint => savepoint.insert(cardCommentVersion)
      .values({ commentId: comment.id, version: 2, body: 'Again', editorId: ownerId }))

    expect(await transaction.select({ version: cardCommentVersion.version, body: cardCommentVersion.body, editorId: cardCommentVersion.editorId })
      .from(cardCommentVersion).where(eq(cardCommentVersion.commentId, comment.id)).orderBy(asc(cardCommentVersion.version)))
      .toEqual([
        { version: 1, body: 'First', editorId: ownerId },
        { version: 2, body: 'Second', editorId: otherId }
      ])
    const [latest] = await transaction.select({ body: cardCommentVersion.body }).from(cardComment)
      .innerJoin(cardCommentVersion, and(
        eq(cardCommentVersion.commentId, cardComment.id),
        eq(cardCommentVersion.version, cardComment.latestVersion)
      ))
      .where(eq(cardComment.id, comment.id))
    expect(latest).toEqual({ body: 'Second' })
  })
})

test('soft-deletes with both deletion columns and keeps every version', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, key } = await seed(transaction)
    const comment = await createComment(transaction as never, ownerId, key, 'Gone soon')

    await refused(transaction, savepoint => savepoint.update(cardComment).set({ deletedAt: new Date() }).where(eq(cardComment.id, comment.id)))
    await refused(transaction, savepoint => savepoint.update(cardComment).set({ deletedById: ownerId }).where(eq(cardComment.id, comment.id)))
    await transaction.update(cardComment).set({ deletedAt: new Date(), deletedById: ownerId }).where(eq(cardComment.id, comment.id))

    expect(await transaction.select().from(cardCommentVersion).where(eq(cardCommentVersion.commentId, comment.id))).toHaveLength(1)
  })
})

test('keeps the card, the author and the editor from being hard-deleted while comments depend on them', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, cardId, key } = await seed(transaction)
    const comment = await createComment(transaction as never, ownerId, key, 'Pinned')
    await transaction.insert(cardCommentVersion).values({ commentId: comment.id, version: 2, body: 'Edited', editorId: otherId })

    await refused(transaction, savepoint => savepoint.delete(card).where(eq(card.id, cardId)))
    await refused(transaction, savepoint => savepoint.delete(user).where(eq(user.id, ownerId)))
    await refused(transaction, savepoint => savepoint.delete(user).where(eq(user.id, otherId)))

    expect(await transaction.select().from(cardComment).where(eq(cardComment.id, comment.id))).toHaveLength(1)
  })
})
