import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { asc, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardComment, cardCommentVersion } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createDefaultSections } from '../projects/sections'
import { CommentDeletedError, CommentForbiddenError, CommentNotFoundError, deleteComment, editComment } from './change-comment'
import { createComment } from './create-comment'
import { deleteCard } from './delete-card'
import { listComments } from './list-comments'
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
  const [first, second] = await transaction.insert(card)
    .values([
      { projectId: own!.id, number: 1, rank: 1, title: 'Card' },
      { projectId: own!.id, number: 2, rank: 2, title: 'Other card' }
    ])
    .returning({ id: card.id })
  return { projectId: own!.id, ownerId, otherId, cardId: first!.id, key: `${own!.prefix}-1`, otherKey: `${own!.prefix}-2`, otherCardId: second!.id }
}

// Another user's comment on the owner's card, as project roles will allow; V1 has no API to write one.
async function foreignComment(transaction: DatabaseTransaction, cardId: string, authorId: string) {
  const [comment] = await transaction.insert(cardComment).values({ cardId, authorId }).returning({ id: cardComment.id })
  await transaction.insert(cardCommentVersion).values({ commentId: comment!.id, version: 1, body: 'Their words', editorId: authorId })
  return comment!.id
}

const versions = (transaction: DatabaseTransaction, commentId: string) =>
  transaction.select({ version: cardCommentVersion.version, body: cardCommentVersion.body, editorId: cardCommentVersion.editorId })
    .from(cardCommentVersion).where(eq(cardCommentVersion.commentId, commentId)).orderBy(asc(cardCommentVersion.version))

const events = (transaction: DatabaseTransaction, commentId: string, type: string) =>
  transaction.select().from(domainEvent).where(eq(domainEvent.aggregateId, commentId))
    .then(rows => rows.filter(row => row.type === type))

test('editing appends a version, marks the comment edited and keeps its author', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, key } = await seed(transaction)
    const comment = await createComment(transaction as never, ownerId, key, 'Frist')

    const edited = await editComment(transaction as never, ownerId, key, comment.id, 'First')
    await editComment(transaction as never, ownerId, key, comment.id, 'First!')

    expect(edited).toMatchObject({ id: comment.id, author: { id: ownerId, name: 'Owner' }, body: 'First', createdAt: comment.createdAt, deletedAt: null })
    expect(edited.editedAt).not.toBeNull()
    expect(await versions(transaction, comment.id)).toEqual([
      { version: 1, body: 'Frist', editorId: ownerId },
      { version: 2, body: 'First', editorId: ownerId },
      { version: 3, body: 'First!', editorId: ownerId }
    ])
    expect((await listComments(transaction, ownerId, key))?.[0]).toMatchObject({ body: 'First!', author: { id: ownerId } })
  })
})

test('records comment.updated and comment.deleted with identifiers only, atomically with the change', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, cardId, key } = await seed(transaction)
    const comment = await createComment(transaction as never, ownerId, key, 'Draft')

    await editComment(transaction as never, ownerId, key, comment.id, 'Secret plan')
    expect(await events(transaction, comment.id, 'comment.updated')).toEqual([expect.objectContaining({
      version: 1, actorId: ownerId, aggregateType: 'card_comment', payload: { cardId, key, version: 2 }
    })])

    // A refused body rolls back the edit: no version, no event.
    await expect(editComment(transaction as never, ownerId, key, comment.id, ' \n')).rejects.toThrow()
    expect(await versions(transaction, comment.id)).toHaveLength(2)
    expect(await events(transaction, comment.id, 'comment.updated')).toHaveLength(1)

    await deleteComment(transaction as never, ownerId, key, comment.id)
    const deleted = await events(transaction, comment.id, 'comment.deleted')
    expect(deleted).toEqual([expect.objectContaining({ actorId: ownerId, payload: { cardId, key } })])
    expect(JSON.stringify(deleted)).not.toContain('Secret plan')
  })
})

test('soft-deletes into a tombstone that keeps every version and takes no further change', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, key } = await seed(transaction)
    const comment = await createComment(transaction as never, ownerId, key, 'Oops')

    const tombstone = await deleteComment(transaction as never, ownerId, key, comment.id)

    expect(tombstone).toMatchObject({ id: comment.id, body: null, author: { id: ownerId } })
    expect(tombstone.deletedAt).not.toBeNull()
    expect(await transaction.select({ deletedById: cardComment.deletedById }).from(cardComment).where(eq(cardComment.id, comment.id)))
      .toEqual([{ deletedById: ownerId }])
    await expect(editComment(transaction as never, ownerId, key, comment.id, 'Back')).rejects.toThrow(CommentDeletedError)
    await expect(deleteComment(transaction as never, ownerId, key, comment.id)).rejects.toThrow(CommentDeletedError)
    expect(await versions(transaction, comment.id)).toEqual([{ version: 1, body: 'Oops', editorId: ownerId }])
    expect(await events(transaction, comment.id, 'comment.deleted')).toHaveLength(1)
  })
})

test('lets the project administrator delete another user\'s comment but never edit it', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, cardId, key } = await seed(transaction)
    const commentId = await foreignComment(transaction, cardId, otherId)

    await expect(editComment(transaction as never, ownerId, key, commentId, 'My words')).rejects.toThrow(CommentForbiddenError)
    expect(await versions(transaction, commentId)).toEqual([{ version: 1, body: 'Their words', editorId: otherId }])
    expect(await events(transaction, commentId, 'comment.updated')).toHaveLength(0)

    await expect(deleteComment(transaction as never, ownerId, key, commentId)).resolves.toMatchObject({ body: null, author: { id: otherId } })
    expect(await transaction.select({ deletedById: cardComment.deletedById }).from(cardComment).where(eq(cardComment.id, commentId)))
      .toEqual([{ deletedById: ownerId }])
  })
})

test('edits and deletes comments on Done cards', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { projectId, ownerId, cardId, key } = await seed(transaction)
    const comment = await createComment(transaction as never, ownerId, key, 'Shipped')
    await transaction.update(card).set({ statusId: await statusIdOf(transaction, projectId, 'done') }).where(eq(card.id, cardId))

    await expect(editComment(transaction as never, ownerId, key, comment.id, 'Shipped it')).resolves.toMatchObject({ body: 'Shipped it' })
    await expect(deleteComment(transaction as never, ownerId, key, comment.id)).resolves.toMatchObject({ body: null })
  })
})

test('hides comments of foreign projects, other cards and deleted cards', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, key, otherKey } = await seed(transaction)
    const comment = await createComment(transaction as never, ownerId, key, 'Mine')

    for (const [actor, cardKey, commentId] of [
      [otherId, key, comment.id],
      [ownerId, otherKey, comment.id],
      [ownerId, key, randomUUID()],
      [ownerId, 'not a key', comment.id]
    ] as const) {
      await expect(editComment(transaction as never, actor, cardKey, commentId, 'Hijacked')).rejects.toThrow(CommentNotFoundError)
      await expect(deleteComment(transaction as never, actor, cardKey, commentId)).rejects.toThrow(CommentNotFoundError)
    }
    expect(await versions(transaction, comment.id)).toHaveLength(1)

    await deleteCard(transaction as never, ownerId, key)
    await expect(editComment(transaction as never, ownerId, key, comment.id, 'Ghost')).rejects.toThrow(CommentNotFoundError)
  })
})
