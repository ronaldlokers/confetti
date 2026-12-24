import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardWatch } from '#server/database/schema/card-watch'
import { cardComment } from '#server/database/schema/comment'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { ArchivedProjectError, setProjectArchived } from '../projects/archive-project'
import { createDefaultSections } from '../projects/sections'
import { ArchivedCardError } from './archive-card'
import { setCardAssignee } from './card-assignees'
import { setCardWatching } from './card-watchers'
import { createCard } from './create-card'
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

// A project with an owner, a member and a viewer, and a card the owner created.
async function seed(transaction: DatabaseTransaction) {
  const ids = { ownerId: randomUUID(), memberId: randomUUID(), viewerId: randomUUID(), outsiderId: randomUUID() }
  await transaction.insert(user).values(Object.entries(ids).map(([name, id]) => ({ id, name, email: `${id}@example.com` })))
  const [own] = await transaction.insert(project).values({ ownerId: ids.ownerId, name: 'Watchers', prefix: uniquePrefix() }).returning()
  await syncProjectOwners(transaction)
  await transaction.insert(projectMember).values([
    { projectId: own!.id, userId: ids.memberId, role: 'member' },
    { projectId: own!.id, userId: ids.viewerId, role: 'viewer' }
  ])
  await createDefaultSections(transaction, own!.id)
  const created = await createCard(transaction as never, ids.ownerId, own!.id, { title: 'Watch me' } as never)
  const { key, id: cardId } = created!
  const watchers = async () => (await getCard(transaction, key, ids.ownerId))!.watchers.map(person => [person.id, person.reason])
  const watch = (actorId: string, on: boolean) => setCardWatching(transaction as never, actorId, key, on)
  return { ...ids, projectId: own!.id, cardId, key, watchers, watch }
}

test('the author, assignees and commenters watch for as long as that holds', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, viewerId, cardId, key, watchers } = await seed(transaction)
    expect(await watchers()).toEqual([[ownerId, 'author']])

    await setCardAssignee(transaction as never, ownerId, key, memberId, true)
    const [comment] = await transaction.insert(cardComment).values({ cardId, authorId: viewerId }).returning()
    expect(await watchers()).toEqual([[ownerId, 'author'], [memberId, 'assignee'], [viewerId, 'commented']])

    await setCardAssignee(transaction as never, ownerId, key, memberId, false)
    await transaction.update(cardComment).set({ deletedAt: new Date(), deletedById: viewerId }).where(eq(cardComment.id, comment!.id))
    expect(await watchers()).toEqual([[ownerId, 'author']])
  })
})

test('stopping wins over every later reason until the person watches again', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, memberId, cardId, key, watchers, watch } = await seed(transaction)
    await watch(memberId, false)
    await setCardAssignee(transaction as never, ownerId, key, memberId, true)
    await transaction.insert(cardComment).values({ cardId, authorId: memberId })
    expect(await watchers()).toEqual([[ownerId, 'author']])

    await watch(ownerId, false)
    expect(await watchers()).toEqual([])

    await watch(memberId, true)
    expect(await watchers()).toEqual([[memberId, 'assignee']])
  })
})

test('a Viewer watches by choice, without an event, and an outsider cannot', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, viewerId, outsiderId, projectId, watchers, watch } = await seed(transaction)
    const events = () => transaction.select().from(domainEvent).where(eq(domainEvent.projectId, projectId))
    const before = (await events()).length
    expect((await watch(viewerId, true)).watchers).toEqual([
      expect.objectContaining({ id: ownerId, reason: 'author' }),
      { id: viewerId, name: 'viewerId', image: null, agent: false, reason: 'watching' }
    ])
    await watch(viewerId, true)
    expect(await watchers()).toHaveLength(2)
    expect(await events()).toHaveLength(before)
    await expect(watch(outsiderId, true)).rejects.toThrow(CardNotFoundError)
  })
})

test('someone who left the project no longer watches, and starts afresh when they return', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, viewerId, projectId, cardId, watchers, watch } = await seed(transaction)
    await transaction.insert(cardComment).values({ cardId, authorId: viewerId })
    await watch(viewerId, false)
    await transaction.delete(projectMember).where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, viewerId)))
    expect(await watchers()).toEqual([[ownerId, 'author']])
    expect(await transaction.select().from(cardWatch).where(eq(cardWatch.cardId, cardId))).toEqual([])
    await transaction.insert(projectMember).values({ projectId, userId: viewerId, role: 'viewer' })
    expect(await watchers()).toEqual([[ownerId, 'author'], [viewerId, 'commented']])
  })
})

test('an archived card or project keeps its watchers and refuses changes', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, viewerId, projectId, cardId, watchers, watch } = await seed(transaction)
    await transaction.update(card).set({ archivedAt: new Date() }).where(eq(card.id, cardId))
    await expect(watch(viewerId, true)).rejects.toThrow(ArchivedCardError)
    await transaction.update(card).set({ archivedAt: null }).where(eq(card.id, cardId))
    await setProjectArchived(transaction as never, ownerId, projectId, true)
    await expect(watch(viewerId, true)).rejects.toThrow(ArchivedProjectError)
    expect(await watchers()).toEqual([[ownerId, 'author']])
  })
})
