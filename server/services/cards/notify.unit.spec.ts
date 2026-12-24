import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { asc, eq, isNotNull } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { domainEvent } from '#server/database/schema/domain-event'
import { notification } from '#server/database/schema/notification'
import { project } from '#server/database/schema/project'
import { projectAgent } from '#server/database/schema/project-agent'
import { projectMember } from '#server/database/schema/project-member'
import { projectStatus } from '#server/database/schema/project-status'
import type { UpdateCardInput } from '#shared/contracts/card'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { removeMember, setMemberRoleAs } from '../projects/members'
import { createDefaultSections } from '../projects/sections'
import { deleteStatus } from '../projects/statuses'
import { setCardArchived } from './archive-card'
import { setCardAssignee } from './card-assignees'
import { setCardWatching } from './card-watchers'
import { deleteComment, editComment } from './change-comment'
import { createCard } from './create-card'
import { createComment } from './create-comment'
import { createTask } from './create-task'
import { deleteCard } from './delete-card'
import { moveCard } from './move-card'
import { addedMentions } from './notify'
import { updateCard } from './update-card'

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

const at = (id: string) => `[@Someone](/people/${id})`

// A project with an owner, two members, a viewer and an agent, and a card the owner created (so the owner watches it).
async function seed(transaction: DatabaseTransaction) {
  const people = { owner: randomUUID(), member: randomUUID(), other: randomUUID(), viewer: randomUUID(), agent: randomUUID(), outsider: randomUUID() }
  const names = Object.fromEntries(Object.entries(people).map(([name, id]) => [id, name]))
  await transaction.insert(user).values(Object.entries(people).map(([name, id]) => ({ id, name, email: `${id}@example.com` })))
  const [own] = await transaction.insert(project).values({ ownerId: people.owner, name: 'Notify', prefix: uniquePrefix() }).returning()
  const projectId = own!.id
  await syncProjectOwners(transaction)
  await transaction.insert(projectAgent).values({ userId: people.agent, projectId })
  await transaction.insert(projectMember).values([
    { projectId, userId: people.member, role: 'member' },
    { projectId, userId: people.other, role: 'member' },
    { projectId, userId: people.viewer, role: 'viewer' },
    { projectId, userId: people.agent, role: 'member' }
  ])
  await createDefaultSections(transaction, projectId)
  const { key, id: cardId } = await createCard(transaction as never, people.owner, projectId, { title: 'Notify me' } as never)

  // Everyone's notifications as "person reason event type", removed after reading so each step stands alone.
  const taken = async () => {
    const rows = await transaction.select({ userId: notification.userId, reason: notification.reason, type: domainEvent.type })
      .from(notification).innerJoin(domainEvent, eq(domainEvent.id, notification.eventId))
      .where(eq(notification.projectId, projectId))
    await transaction.delete(notification).where(eq(notification.projectId, projectId))
    return rows.map(row => `${names[row.userId]} ${row.reason} ${row.type}`).sort()
  }
  const kept = () => transaction.select().from(notification).where(eq(notification.projectId, projectId))
  return {
    ...people, projectId, key, cardId, taken, kept,
    watch: (actorId: string, on = true) => setCardWatching(transaction as never, actorId, key, on),
    assign: (actorId: string, userId: string, on = true) => setCardAssignee(transaction as never, actorId, key, userId, on),
    comment: (actorId: string, body: string) => createComment(transaction as never, actorId, key, body),
    update: (actorId: string, input: UpdateCardInput) => updateCard(transaction as never, actorId, key, input)
  }
}

test('finds the people a text newly mentions, once each', () => {
  expect(addedMentions(`${at('a')} and ${at('b')}, ${at('a')} [a link](/people/c) @d`)).toEqual(['a', 'b'])
  expect(addedMentions(`${at('a')} ${at('b')}`, at('a'))).toEqual(['b'])
  expect(addedMentions(null, at('a'))).toEqual([])
})

test('a mention inside code is not a mention', () => {
  const code = `\`${at('a')}\`\n\n\`\`\`\n${at('b')}\n\`\`\`\n\n    ${at('c')}`
  expect(addedMentions(code)).toEqual([])
  expect(addedMentions(`${code}\n\n- **${at('d')}**`)).toEqual(['d'])
  // Taken out of the code, it mentions the person for the first time.
  expect(addedMentions(at('a'), code)).toEqual(['a'])
})

test('a comment notifies the watchers, and a mentioned watcher only of the mention', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { member, other, viewer, agent, outsider, taken, watch, comment } = await seed(transaction)
    await watch(viewer)
    await watch(other)
    await watch(agent)
    await comment(member, `Hello ${at(viewer)} ${at(agent)} ${at(outsider)} ${at(member)}`)
    expect(await taken()).toEqual(['other watching comment.created', 'owner watching comment.created', 'viewer mentioned comment.created'])
  })
})

test('editing a comment notifies only newly mentioned people, and deleting it removes its notifications', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, other, viewer, key, taken, kept, comment } = await seed(transaction)
    const { id } = await comment(member, `Hello ${at(viewer)}`)
    await taken()
    const edit = (body: string) => editComment(transaction as never, member, key, id, body)
    await edit(`Hi ${at(viewer)}`)
    expect(await taken()).toEqual([])
    await edit(`Hi ${at(viewer)} ${at(other)}`)
    expect(await taken()).toEqual(['other mentioned comment.updated'])

    const later = await comment(member, `Bye ${at(viewer)}`)
    await comment(member, 'This one stays')
    await editComment(transaction as never, member, key, later.id, `Bye ${at(viewer)} ${at(other)}`)
    expect(await kept()).toHaveLength(4)
    await deleteComment(transaction as never, owner, key, later.id)
    expect(await taken()).toEqual(['owner watching comment.created'])
  })
})

test('assigning and unassigning notify that person and the watchers, but never the actor', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, other, agent, taken, assign, watch } = await seed(transaction)
    await assign(owner, member)
    expect(await taken()).toEqual(['member assigned card.assignee.added'])
    await assign(owner, member)
    expect(await taken()).toEqual([])
    await assign(member, other)
    expect(await taken()).toEqual(['other assigned card.assignee.added', 'owner watching card.assignee.added'])
    await assign(member, member, false)
    expect(await taken()).toEqual(['other watching card.assignee.removed', 'owner watching card.assignee.removed'])
    await assign(owner, other, false)
    expect(await taken()).toEqual(['other unassigned card.assignee.removed'])
    await watch(owner, false)
    await assign(member, agent)
    expect(await taken()).toEqual([])
  })
})

test('someone who stopped watching still hears about mentions and assignments', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, other, taken, watch, assign, comment } = await seed(transaction)
    await watch(owner, false)
    await comment(member, 'Nobody watches')
    expect(await taken()).toEqual([])
    await comment(other, `Hello ${at(owner)}`)
    expect(await taken()).toEqual(['member watching comment.created', 'owner mentioned comment.created'])
    await assign(other, owner)
    expect(await taken()).toEqual(['member watching card.assignee.added', 'owner assigned card.assignee.added'])
  })
})

test('a status change notifies the watchers from the card page and from the board, other fields do not', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { member, key, taken, update } = await seed(transaction)
    await update(member, { title: 'Renamed', priority: 'high', dueDate: '2027-01-01', description: 'No mention' })
    expect(await taken()).toEqual([])
    await update(member, { status: 'in_progress' })
    expect(await taken()).toEqual(['owner watching card.updated'])
    await moveCard(transaction as never, member, key, { backlogSection: 'inbox', beforeCardKey: null, status: 'done' })
    expect(await taken()).toEqual(['owner watching card.updated'])
    await moveCard(transaction as never, member, key, { backlogSection: 'refined', beforeCardKey: null })
    expect(await taken()).toEqual([])
  })
})

test('one save that changes several things gives each person one notification', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, other, viewer, projectId, taken, update } = await seed(transaction)
    await update(member, { status: 'in_progress', assigneeIds: [other, owner], description: `Ask ${at(viewer)} and ${at(owner)}` })
    expect(await taken()).toEqual(['other assigned card.assignee.added', 'owner mentioned card.updated', 'viewer mentioned card.updated'])
    await update(member, { description: `Please ask ${at(viewer)} and ${at(owner)}` })
    expect(await taken()).toEqual([])
    await update(member, { assigneeIds: [owner] })
    expect(await taken()).toEqual(['other unassigned card.assignee.removed', 'owner watching card.assignee.removed'])

    await createCard(transaction as never, owner, projectId, {
      title: 'New', backlogSection: 'inbox', description: `For ${at(member)}`, assigneeIds: [member, other]
    } as never)
    expect(await taken()).toEqual(['member mentioned card.created', 'other assigned card.assignee.added'])
  })
})

test('a task tells its own watchers, not those of its issue', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, other, key, taken, watch } = await seed(transaction)
    await watch(other)
    const task = await createTask(transaction as never, member, key, { title: 'Task' } as never)
    await updateCard(transaction as never, owner, task.key, { status: 'done' })
    expect(await taken()).toEqual(['member watching card.updated'])
  })
})

test('changes to the project setup notify nobody', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, other, projectId, taken, watch, assign, update } = await seed(transaction)
    await watch(other)
    const statuses = await transaction.select().from(projectStatus).where(eq(projectStatus.projectId, projectId)).orderBy(asc(projectStatus.position))
    const idOf = (category: string) => statuses.find(status => status.category === category)!.id
    await update(owner, { status: 'in_progress' })
    await assign(owner, member)
    await taken()
    const updates = async () => (await transaction.select().from(domainEvent).where(eq(domainEvent.projectId, projectId))).length

    const before = await updates()
    await deleteStatus(transaction as never, owner, projectId, idOf('in_progress'), idOf('done'))
    await setMemberRoleAs(transaction as never, owner, projectId, member, 'viewer')
    expect(await updates()).toBe(before + 2)
    expect(await taken()).toEqual([])
  })
})

test('leaving the project or deleting the card removes notifications, archiving keeps them', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { owner, member, other, viewer, projectId, key, kept, comment } = await seed(transaction)
    await comment(member, `Hello ${at(other)} ${at(viewer)}`)
    expect(await kept()).toHaveLength(3)
    expect(await transaction.select().from(notification).where(isNotNull(notification.readAt))).toEqual([])
    await removeMember(transaction as never, projectId, other)
    expect((await kept()).map(row => row.userId).sort()).toEqual([owner, viewer].sort())
    await setCardArchived(transaction as never, owner, key, true)
    expect(await kept()).toHaveLength(2)
    await setCardArchived(transaction as never, owner, key, false)
    await deleteCard(transaction as never, owner, key)
    expect(await kept()).toEqual([])
  })
})
