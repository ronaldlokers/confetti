import { randomUUID } from 'node:crypto'

import { eq, sql } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { notification } from '#server/database/schema/notification'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import { notificationQuerySchema } from '#shared/contracts/notification'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { setCardArchived } from './cards/archive-card'
import { setCardAssignee } from './cards/card-assignees'
import { setCardWatching } from './cards/card-watchers'
import { editComment } from './cards/change-comment'
import { createCard } from './cards/create-card'
import { createComment } from './cards/create-comment'
import { excerpt } from './cards/notify'
import { updateCard } from './cards/update-card'
import { hasNotification, listNotifications, markAllNotificationsRead, setNotificationRead } from './notifications'
import { InvalidTimelineCursorError } from './projects/list-project-timeline'
import { createDefaultSections } from './projects/sections'

const at = (id: string) => `[@Someone](/people/${id})`

// The owner created the card, so they watch it.
async function seed(transaction: DatabaseTransaction) {
  const [owner, member, agent] = [randomUUID(), randomUUID(), randomUUID()]
  await transaction.insert(user).values([['Owner', owner], ['Member', member], ['Agent', agent]].map(([name, id]) => ({ id: id!, name: name!, email: `${id}@example.com` })))
  const [own] = await transaction.insert(project).values({ ownerId: owner, name: 'Inbox', prefix: uniquePrefix() }).returning()
  const projectId = own!.id
  await syncProjectOwners(transaction)
  await transaction.insert(projectAgent).values({ userId: agent, projectId })
  await transaction.insert(projectMember).values([{ projectId, userId: member, role: 'member' }, { projectId, userId: agent, role: 'member' }])
  await createDefaultSections(transaction, projectId)
  const { key } = await createCard(transaction as never, owner, projectId, { title: 'Party' } as never)

  // now() stands still in a transaction, so every notification so far moves an hour back to keep the order of the changes.
  const step = async <T>(change: Promise<T>) => {
    const result = await change
    await transaction.update(notification).set({ createdAt: sql`${notification.createdAt} - interval '1 hour'` }).where(eq(notification.projectId, projectId))
    return result
  }
  return {
    owner, member, agent, projectId, key,
    comment: (actorId: string, body: string) => step(createComment(transaction as never, actorId, key, body)),
    assign: (actorId: string, userId: string, on = true) => step(setCardAssignee(transaction as never, actorId, key, userId, on)),
    update: (actorId: string, input: object) => step(updateCard(transaction as never, actorId, key, input)),
    list: (userId: string, query: object = {}) => listNotifications(transaction, userId, notificationQuerySchema.parse(query))
  }
}

test('an excerpt is plain text, from the block that mentions the reader when there is one', () => {
  expect(excerpt(`# **Big** news\n\nHello ${at('a')},\nsee [the plan](https://example.com) and \`code\``, 'a')).toBe('Hello @Someone, see the plan and code')
  expect(excerpt('# **Big** news\n\nMore', 'a')).toBe('Big news')
  expect(excerpt('```\nconst a = 1\n```')).toBe('const a = 1')
  expect(excerpt('x'.repeat(300))).toBe(`${'x'.repeat(200)}…`)
  expect(excerpt(null)).toBeNull()
})

test('tells what happened, newest first', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, agent, key, comment, assign, update, list } = await seed(transaction)
    const first = await comment(agent, 'Plain comment')
    await comment(member, `Intro\n\nAsk ${at(owner)}`)
    await update(member, { status: 'in_progress' })
    await assign(member, member)
    await assign(member, owner)
    await assign(member, owner, false)
    await update(member, { description: `Read this, ${at(owner)}` })
    await editComment(transaction as never, agent, key, first.id, 'Edited comment')

    const { items, unread, nextCursor } = await list(owner)
    const them = { id: member, name: 'Member' }
    expect(items.map(({ id, createdAt, ...item }) => item)).toEqual([
      { kind: 'mentioned', excerpt: 'Read this, @Someone' },
      { kind: 'unassigned', person: { id: owner, name: 'Owner' } },
      { kind: 'assigned', person: { id: owner, name: 'Owner' } },
      { kind: 'assigned', person: them },
      { kind: 'status', status: { from: { category: 'todo', name: 'To Do' }, to: { category: 'in_progress', name: 'In Progress' } } },
      { kind: 'mentioned', excerpt: 'Ask @Someone', commentId: expect.any(String) },
      { kind: 'commented', excerpt: 'Edited comment', commentId: first.id, actor: { id: agent, name: 'Agent', agent: true } }
    ].map(item => ({
      actor: { ...them, agent: false }, person: null, card: { key, title: 'Party' }, commentId: null, excerpt: null, status: null, read: false, watching: true, ...item
    })))
    expect(items.map(item => item.createdAt)).toEqual(items.map(item => item.createdAt).sort().reverse())
    expect({ unread, nextCursor }).toEqual({ unread: 7, nextCursor: null })
  })
})

test('pages follow each other, and the unread count covers everything', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, comment, list } = await seed(transaction)
    for (const body of ['1', '2', '3', '4', '5']) await comment(member, body)
    const bodies = (page: Awaited<ReturnType<typeof list>>) => page.items.map(item => item.excerpt).join('')

    const first = await list(owner, { limit: 2 })
    expect(bodies(first)).toBe('54')
    expect(first.unread).toBe(5)
    const second = await list(owner, { limit: 2, before: first.nextCursor })
    expect(bodies(second)).toBe('32')
    const third = await list(owner, { limit: 2, before: second.nextCursor })
    expect(bodies(third)).toBe('1')
    expect(third.nextCursor).toBeNull()

    await setNotificationRead(transaction, owner, second.items[0]!.id, true)
    const unread = await list(owner, { unread: 'true', limit: 3 })
    expect(bodies(unread)).toBe('542')
    expect(unread.unread).toBe(4)
    expect(bodies(await list(owner, { unread: 'true', before: unread.nextCursor }))).toBe('1')
    await expect(list(owner, { before: 'nonsense' })).rejects.toThrow(InvalidTimelineCursorError)
  })
})

test('people read only their own notifications, and marking again keeps the first time', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, comment, list } = await seed(transaction)
    await comment(member, 'One')
    await comment(member, 'Two')
    await comment(owner, 'For the member')
    const [two] = (await list(owner)).items

    expect(await setNotificationRead(transaction, member, two!.id, true)).toBe(false)
    expect((await list(owner)).unread).toBe(2)
    expect(await setNotificationRead(transaction, owner, two!.id, true)).toBe(true)
    const earlier = new Date('2026-01-01T00:00:00Z')
    await transaction.update(notification).set({ readAt: earlier }).where(eq(notification.id, two!.id))
    await setNotificationRead(transaction, owner, two!.id, true)
    await markAllNotificationsRead(transaction, owner)
    const [stored] = await transaction.select().from(notification).where(eq(notification.id, two!.id))
    expect(stored!.readAt).toEqual(earlier)
    expect((await list(owner)).items.map(item => item.read)).toEqual([true, true])
    expect((await list(member)).unread).toBe(1)

    await setNotificationRead(transaction, owner, two!.id, false)
    expect((await list(owner)).items.map(item => item.read)).toEqual([false, true])
  })
})

test('says whether the reader still watches the card, and never for an archived one', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, projectId, key, comment, assign, list } = await seed(transaction)
    const watching = async (userId: string) => (await list(userId)).items[0]!.watching
    await comment(owner, `Hello ${at(member)}`)
    // A mention alone does not make someone watch; being assigned does.
    expect(await watching(member)).toBe(false)
    await assign(owner, member)
    expect(await watching(member)).toBe(true)
    await setCardWatching(transaction as never, member, key, false)
    expect(await watching(member)).toBe(false)

    await comment(member, 'Hi')
    expect(await watching(owner)).toBe(true)
    await setCardArchived(transaction as never, owner, key, true)
    expect(await watching(owner)).toBe(false)
    await setCardArchived(transaction as never, owner, key, false)
    await transaction.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId))
    expect(await watching(owner)).toBe(false)
  })
})

test('a list of projects limits what is listed, counted and marked', async () => {
  await inRollbackTransaction(async (transaction) => {
    const one = await seed(transaction)
    const two = await seed(transaction)
    await one.comment(one.member, 'First')
    await two.comment(two.member, 'Second')
    // One reader with notifications in two projects.
    const reader = one.owner
    await transaction.insert(projectMember).values({ projectId: two.projectId, userId: reader, role: 'member' })
    await transaction.update(notification).set({ userId: reader }).where(eq(notification.userId, two.owner))
    const list = (query: object = {}, projectIds?: string[]) => listNotifications(transaction, reader, notificationQuerySchema.parse(query), projectIds)
    const seen = async (page: ReturnType<typeof list>) => {
      const { items, unread } = await page
      return [items.map(item => item.excerpt).sort(), unread]
    }

    expect(await seen(list())).toEqual([['First', 'Second'], 2])
    expect(await seen(list({}, [one.projectId]))).toEqual([['First'], 1])
    expect(await seen(list({}, []))).toEqual([[], 0])
    expect(await seen(list({ project: two.projectId }))).toEqual([['Second'], 1])
    expect(await seen(list({ project: two.projectId }, [one.projectId]))).toEqual([[], 0])

    const [second] = (await list({ project: two.projectId })).items
    expect(await hasNotification(transaction, reader, second!.id, [one.projectId])).toBe(false)
    expect(await hasNotification(transaction, reader, second!.id, [two.projectId])).toBe(true)
    expect(await setNotificationRead(transaction, reader, second!.id, true, [one.projectId])).toBe(false)
    await markAllNotificationsRead(transaction, reader, [one.projectId])
    expect(await seen(list({ unread: 'true' }))).toEqual([['Second'], 1])
  })
})
