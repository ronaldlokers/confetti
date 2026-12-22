import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, asc, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardComment, cardCommentVersion } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { COMMENT_BODY_MAX_LENGTH } from '#shared/constants/card'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createDefaultSections } from '../projects/sections'
import { createComment } from './create-comment'
import { deleteCard } from './delete-card'
import { deleteTask } from './delete-task'
import { listComments } from './list-comments'
import { CardNotFoundError } from './update-card'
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
  await syncProjectOwners(transaction)
  await createDefaultSections(transaction, own!.id)
  const [created] = await transaction.insert(card)
    .values({ projectId: own!.id, number: 1, rank: 1, title: 'Card' })
    .returning({ id: card.id })
  return { projectId: own!.id, ownerId, otherId, cardId: created!.id, key: `${own!.prefix}-1` }
}

test('creates a comment with its author, creation time and first version', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, cardId, key } = await seed(transaction)

    const comment = await createComment(transaction as never, ownerId, key, '**Looks** good')

    expect(comment).toMatchObject({
      author: { id: ownerId, name: 'Owner' }, body: '**Looks** good', editedAt: null, deletedAt: null
    })
    expect(await transaction.select({ cardId: cardComment.cardId, authorId: cardComment.authorId, latestVersion: cardComment.latestVersion })
      .from(cardComment).where(eq(cardComment.id, comment.id)))
      .toEqual([{ cardId, authorId: ownerId, latestVersion: 1 }])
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

test('records comment.created with identifiers only, in the same transaction as the comment', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, cardId, key } = await seed(transaction)
    const comment = await createComment(transaction as never, ownerId, key, 'Secret plan')

    const events = await transaction.select().from(domainEvent).where(eq(domainEvent.aggregateId, comment.id))
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'comment.created', version: 1, actorId: ownerId, aggregateType: 'card_comment',
      payload: { cardId, key }
    })
    expect(JSON.stringify(events[0]!.payload)).not.toContain('Secret plan')

    // A refused body rolls back the whole transaction: no comment and no event.
    const before = await transaction.select().from(domainEvent).where(eq(domainEvent.type, 'comment.created'))
    await expect(createComment(transaction as never, ownerId, key, ' ')).rejects.toThrow()
    expect(await transaction.select().from(domainEvent).where(eq(domainEvent.type, 'comment.created'))).toHaveLength(before.length)
  })
})

test('lists comments oldest first with author, latest Markdown, edited state and tombstones', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { projectId, ownerId, otherId, cardId, key } = await seed(transaction)
    await transaction.update(card).set({ statusId: await statusIdOf(transaction, projectId, 'done') }).where(eq(card.id, cardId))
    const first = await createComment(transaction as never, ownerId, key, 'First')
    const second = await createComment(transaction as never, ownerId, key, 'Second')
    const third = await createComment(transaction as never, ownerId, key, 'Removed text')
    // One transaction shares now(): spread the creation times to pin the order.
    await transaction.update(cardComment).set({ createdAt: new Date('2026-12-01T10:00:00Z') }).where(eq(cardComment.id, second.id))
    await transaction.update(cardComment).set({ createdAt: new Date('2026-12-02T10:00:00Z') }).where(eq(cardComment.id, first.id))
    await transaction.update(cardComment).set({ createdAt: new Date('2026-12-03T10:00:00Z') }).where(eq(cardComment.id, third.id))
    await transaction.insert(cardCommentVersion).values({ commentId: first.id, version: 2, body: 'First, edited', editorId: otherId })
    await transaction.update(cardComment).set({ latestVersion: 2 }).where(eq(cardComment.id, first.id))
    await transaction.update(cardComment).set({ deletedAt: new Date(), deletedById: ownerId }).where(eq(cardComment.id, third.id))

    const comments = await listComments(transaction, ownerId, key)

    expect(comments?.map(({ id, body }) => ({ id, body }))).toEqual([
      { id: second.id, body: 'Second' },
      { id: first.id, body: 'First, edited' },
      { id: third.id, body: null }
    ])
    expect(comments?.[0]).toMatchObject({ author: { id: ownerId, name: 'Owner' }, editedAt: null, deletedAt: null })
    expect(comments?.[1]?.editedAt).toEqual(expect.any(String))
    expect(comments?.[2]?.deletedAt).toEqual(expect.any(String))
    expect(JSON.stringify(comments)).not.toContain('Removed text')
  })
})

test('lists nothing for a card the actor does not own or that does not exist', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, key } = await seed(transaction)
    await createComment(transaction as never, ownerId, key, 'Private')

    expect(await listComments(transaction, otherId, key)).toBeUndefined()
    expect(await listComments(transaction, ownerId, `${key}9`)).toBeUndefined()
    expect(await listComments(transaction, ownerId, 'not a key')).toBeUndefined()
    expect(await listComments(transaction, ownerId, key)).toHaveLength(1)
  })
})

test('deleting an issue or a task removes their comments with every version', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, cardId, key } = await seed(transaction)
    const prefix = key.slice(0, key.lastIndexOf('-'))
    const [issue] = await transaction.select({ projectId: card.projectId }).from(card).where(eq(card.id, cardId))
    const [task] = await transaction.insert(card)
      .values({ projectId: issue!.projectId, number: 2, rank: 2, title: 'Task', type: 'task', parentCardId: cardId })
      .returning({ id: card.id })
    await transaction.insert(card).values({ projectId: issue!.projectId, number: 3, rank: 3, title: 'Lone task', type: 'task', parentCardId: cardId })
    await createComment(transaction as never, ownerId, `${prefix}-3`, 'On the lone task')

    await expect(deleteTask(transaction as never, ownerId, `${prefix}-3`)).resolves.toBeUndefined()
    expect(await transaction.select().from(cardComment)
      .innerJoin(card, eq(cardComment.cardId, card.id)).where(eq(card.projectId, issue!.projectId))).toHaveLength(0)

    const onIssue = await createComment(transaction as never, ownerId, key, 'On the issue')
    const onTask = await createComment(transaction as never, ownerId, `${prefix}-2`, 'On the task')
    await expect(deleteCard(transaction as never, ownerId, key)).resolves.toBeUndefined()

    expect(await transaction.select().from(card).where(eq(card.id, task!.id))).toHaveLength(0)
    for (const id of [onIssue.id, onTask.id]) {
      expect(await transaction.select().from(cardComment).where(eq(cardComment.id, id))).toHaveLength(0)
      expect(await transaction.select().from(cardCommentVersion).where(eq(cardCommentVersion.commentId, id))).toHaveLength(0)
    }
  })
})
