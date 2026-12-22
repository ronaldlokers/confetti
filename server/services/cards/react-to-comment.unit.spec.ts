import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, asc, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardCommentReaction } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createDefaultSections } from '../projects/sections'
import { CommentDeletedError, deleteComment } from './change-comment'
import { createComment } from './create-comment'
import { deleteCard } from './delete-card'
import { listComments } from './list-comments'
import { setReaction } from './react-to-comment'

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
  const [own] = await transaction.insert(project).values({ ownerId, name: 'Reactions', prefix: uniquePrefix() }).returning()
  await syncProjectOwners(transaction)
  await createDefaultSections(transaction, own!.id)
  await transaction.insert(card).values({ projectId: own!.id, number: 1, rank: 1, title: 'Card' })
  const key = `${own!.prefix}-1`
  const comment = await createComment(transaction as never, ownerId, key, 'Hi')
  return { ownerId, otherId, key, commentId: comment.id }
}

const reactionEvents = (transaction: DatabaseTransaction, commentId: string) =>
  transaction.select({ type: domainEvent.type, payload: domainEvent.payload }).from(domainEvent)
    .where(and(eq(domainEvent.aggregateType, 'card_comment'), eq(domainEvent.aggregateId, commentId), eq(domainEvent.type, 'comment.reaction_added')))
    .orderBy(asc(domainEvent.occurredAt))

test('groups reactions by emoji with everyone who reacted, on the user\'s own comment too', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, key, commentId } = await seed(transaction)

    // Another user's earlier reaction, as project roles will allow; V1 has no API to write one.
    await transaction.insert(cardCommentReaction).values({ commentId, userId: otherId, emoji: '👍', createdAt: new Date(Date.now() - 60_000) })
    await setReaction(transaction as never, ownerId, key, commentId, '👍', true)
    const answered = await setReaction(transaction as never, ownerId, key, commentId, '🎉', true)

    const expected = [
      { emoji: '👍', users: [{ id: otherId, name: 'Other' }, { id: ownerId, name: 'Owner' }] },
      { emoji: '🎉', users: [{ id: ownerId, name: 'Owner' }] }
    ]
    expect(answered.reactions).toEqual(expected)
    expect((await listComments(transaction, ownerId, key))![0]!.reactions).toEqual(expected)
  })
})

test('adds at most one reaction per emoji, records only changes, and removes the user\'s own', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, key, commentId } = await seed(transaction)
    await transaction.insert(cardCommentReaction).values({ commentId, userId: otherId, emoji: '👍' })

    await setReaction(transaction as never, ownerId, key, commentId, '👍', true)
    await setReaction(transaction as never, ownerId, key, commentId, '👍', true)
    expect(await reactionEvents(transaction, commentId)).toEqual([
      { type: 'comment.reaction_added', payload: { cardId: expect.any(String), key, emoji: '👍' } }
    ])

    const removed = await setReaction(transaction as never, ownerId, key, commentId, '👍', false)
    await setReaction(transaction as never, ownerId, key, commentId, '👍', false)
    expect(removed.reactions).toEqual([{ emoji: '👍', users: [{ id: otherId, name: 'Other' }] }])
    const removals = await transaction.select().from(domainEvent)
      .where(and(eq(domainEvent.aggregateId, commentId), eq(domainEvent.type, 'comment.reaction_removed')))
    expect(removals).toHaveLength(1)
  })
})

test('hides reactions on a deleted comment and refuses new ones', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, key, commentId } = await seed(transaction)
    await setReaction(transaction as never, ownerId, key, commentId, '👍', true)

    const tombstone = await deleteComment(transaction as never, ownerId, key, commentId)
    expect(tombstone.reactions).toEqual([])
    expect((await listComments(transaction, ownerId, key))![0]!.reactions).toEqual([])
    await expect(setReaction(transaction as never, ownerId, key, commentId, '🎉', true)).rejects.toThrow(CommentDeletedError)
  })
})

test('a card with reacted comments can still be deleted', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, key, commentId } = await seed(transaction)
    await setReaction(transaction as never, ownerId, key, commentId, '👍', true)

    await deleteCard(transaction as never, ownerId, key)
    expect(await transaction.select().from(cardCommentReaction).where(eq(cardCommentReaction.commentId, commentId))).toEqual([])
  })
})
