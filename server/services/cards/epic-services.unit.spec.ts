import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import type { RequestEvent } from 'nuxt/server'
import { afterAll, expect, test, vi } from 'vitest'

import getCardHandler from '#server/api/v1/cards/[key].get'
import updateEpicHandler from '#server/api/v1/cards/[key]/epic.patch'
import listEpicsHandler from '#server/api/v1/projects/[id]/epics/index.get'
import createEpicHandler from '#server/api/v1/projects/[id]/epics/index.post'
import { createDatabase, useDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { requireUser } from '#server/utils/require-user'
import { createCard, createEpic } from './create-card'
import { createTask } from './create-task'
import { getCard } from './get-card'
import { listBacklogCards } from './list-backlog-cards'
import { listBoardCards } from './list-board-cards'
import { listEpics } from './list-epics'
import { moveBacklogCards } from './move-backlog-cards'
import { moveCard } from './move-card'
import { updateCard } from './update-card'
import { updateCardEpic } from './update-card-epic'
import { createDefaultSections } from '#server/services/projects/sections'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

vi.mock('#server/database', async importOriginal => ({
  ...await importOriginal<typeof import('#server/database')>(),
  useDatabase: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl || new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('Epic service tests require the isolated confetti_test database')
}
const database = createDatabase(databaseUrl)
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
afterAll(() => database.$client.end())

async function withProjects(run: (tx: Transaction, ownerId: string, foreignOwnerId: string, projects: (typeof project.$inferSelect)[]) => Promise<void>) {
  await expect(database.transaction(async (tx) => {
    const ownerId = randomUUID()
    const foreignOwnerId = randomUUID()
    await tx.insert(user).values([
      { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
      { id: foreignOwnerId, name: 'Foreign owner', email: `${foreignOwnerId}@example.com` }
    ])
    const projects = await tx.insert(project).values([
      { ownerId, name: 'Project', prefix: 'EA' },
      { ownerId, name: 'Other project', prefix: 'EB' },
      { ownerId: foreignOwnerId, name: 'Foreign project', prefix: 'EC' }
    ]).returning()
    await syncProjectOwners(tx)
    for (const created of projects) await createDefaultSections(tx, created.id)
    await run(tx, ownerId, foreignOwnerId, projects)
    tx.rollback()
  })).rejects.toBeInstanceOf(TransactionRollbackError)
}

const epicInput = { title: 'Release', description: 'Plan' }
const issueInput = { title: 'Issue', description: null, backlogSection: 'ready' } as const

function createEvent(method: string, params: Record<string, string>, body?: unknown) {
  const req = new Request('http://localhost', {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params } } satisfies RequestEvent
}

test('exposes epic membership and progress data through the API response contracts', () => withProjects(async (tx, ownerId, foreignOwnerId, [main]) => {
  vi.mocked(useDatabase).mockReturnValue(tx as unknown as Database)
  vi.mocked(requireUser).mockResolvedValue({ id: ownerId } as Awaited<ReturnType<typeof requireUser>>)
  const params = { id: main!.id }
  const request = createEvent('POST', params, { title: ' Release ' })
  const epic = await createEpicHandler(request)
  expect(request.res.status).toBe(201)
  expect(epic).toMatchObject({ type: 'epic', title: 'Release' })
  await expect(listEpicsHandler(createEvent('GET', params))).resolves.toMatchObject([{ key: epic.key, type: 'epic' }])
  const issue = await createCard(tx, ownerId, main!.id, issueInput)
  await updateCard(tx, ownerId, issue.key, { status: 'done' })

  const issueParams = { key: issue.key }
  await expect(updateEpicHandler(createEvent('PATCH', issueParams, {}))).rejects.toMatchObject({ statusCode: 400 })
  await expect(updateEpicHandler(createEvent('PATCH', issueParams, { epicKey: issue.key }))).rejects.toMatchObject({ statusCode: 422 })
  await expect(updateEpicHandler(createEvent('PATCH', issueParams, { epicKey: epic.key })))
    .resolves.toMatchObject({ epic: { key: epic.key, title: epic.title }, status: 'done', project: params })
  await expect(getCardHandler(createEvent('GET', { key: epic.key })))
    .resolves.toMatchObject({ key: epic.key, tasks: [], issues: [{ key: issue.key, status: 'done', createdAt: expect.any(String) }] })
  await expect(listEpicsHandler(createEvent('GET', params)))
    .resolves.toMatchObject([{ key: epic.key, issueCount: 1, doneCount: 1, inProgressCount: 0 }])

  vi.mocked(requireUser).mockResolvedValue({ id: foreignOwnerId } as Awaited<ReturnType<typeof requireUser>>)
  await expect(listEpicsHandler(createEvent('GET', params))).rejects.toMatchObject({ statusCode: 404 })
  await expect(updateEpicHandler(createEvent('PATCH', issueParams, { epicKey: null }))).rejects.toMatchObject({ statusCode: 404 })
}))

test('creates, lists and edits project epics without exposing them in issue workflows', () => withProjects(async (tx, ownerId, foreignOwnerId, [main, other]) => {
  const epic = await createEpic(tx, ownerId, main!.id, epicInput)
  const issue = await createCard(tx, ownerId, main!.id, issueInput)
  const task = await createTask(tx, ownerId, issue.key, { title: 'Task' })
  await createEpic(tx, ownerId, other!.id, { ...epicInput, title: 'Other' })

  expect(epic).toMatchObject({ type: 'epic', key: 'EA-1', rank: 1, parentCardId: null })
  expect(issue).toMatchObject({ type: 'issue', key: 'EA-2', rank: 2 })
  await expect(listEpics(tx, main!.id, ownerId)).resolves.toMatchObject([{ key: epic.key, type: 'epic' }])
  await expect(listEpics(tx, main!.id, foreignOwnerId)).resolves.toBeUndefined()
  await expect(createEpic(tx, foreignOwnerId, main!.id, epicInput)).rejects.toThrow('Project not found')
  await expect(updateCard(tx, foreignOwnerId, epic.key, { title: 'Not allowed' })).rejects.toThrow('Card not found')
  await expect(updateCard(tx, ownerId, epic.key, { title: 'Edited', description: null }))
    .resolves.toMatchObject({ type: 'epic', title: 'Edited', description: null, rank: epic.rank, status: 'todo' })
  await expect(updateCard(tx, ownerId, epic.key, { status: 'done' })).rejects.toThrow('Epic status')
  await expect(moveCard(tx, ownerId, epic.key, { backlogSection: 'ready', beforeCardKey: null })).rejects.toThrow('Card not found')
  await expect(createTask(tx, ownerId, epic.key, { title: 'Invalid task' })).rejects.toThrow('Task parent not found')
  await expect(listBacklogCards(tx, main!.id, ownerId)).resolves.toMatchObject([{ key: issue.key, hasSubtasks: true }])
  await expect(listBoardCards(tx, main!.id, ownerId)).resolves.toMatchObject([{ key: issue.key }])

  const inboxIssue = await createCard(tx, ownerId, main!.id, { ...issueInput, backlogSection: 'inbox' })
  await expect(moveBacklogCards(tx, ownerId, main!.id, { fromSection: 'inbox', toSection: 'refined', cardKeys: [epic.key] }))
    .rejects.toThrow('Project or cards not found')
  await expect(moveBacklogCards(tx, ownerId, main!.id, { fromSection: 'inbox', toSection: 'refined', cardKeys: [inboxIssue.key] }))
    .resolves.toMatchObject([{ key: inboxIssue.key, backlogSection: 'refined' }])
  expect(task.parentCardId).toBe(issue.id)
}))

test('lists each epic with the progress of its linked issues', () => withProjects(async (tx, ownerId, _foreignOwnerId, [main]) => {
  const epic = await createEpic(tx, ownerId, main!.id, epicInput)
  const empty = await createEpic(tx, ownerId, main!.id, { ...epicInput, title: 'Empty' })
  const todo = await createCard(tx, ownerId, main!.id, issueInput)
  const todoToo = await createCard(tx, ownerId, main!.id, issueInput)
  const active = await createCard(tx, ownerId, main!.id, issueInput)
  const done = await createCard(tx, ownerId, main!.id, issueInput)
  const unlinked = await createCard(tx, ownerId, main!.id, issueInput)
  await updateCard(tx, ownerId, active.key, { status: 'in_progress' })
  await updateCard(tx, ownerId, done.key, { status: 'done' })
  await updateCard(tx, ownerId, unlinked.key, { status: 'done' })
  for (const issue of [todo, todoToo, active, done]) await updateCardEpic(tx, ownerId, issue.key, { epicKey: epic.key })

  await expect(listEpics(tx, main!.id, ownerId)).resolves.toMatchObject([
    { key: epic.key, issueCount: 4, doneCount: 1, inProgressCount: 1 },
    { key: empty.key, issueCount: 0, doneCount: 0, inProgressCount: 0 }
  ])
}))

test('assigns, reassigns and clears an issue epic without changing its workflow or tasks', () => withProjects(async (tx, ownerId, _foreignOwnerId, [main]) => {
  const epic = await createEpic(tx, ownerId, main!.id, epicInput)
  const otherEpic = await createEpic(tx, ownerId, main!.id, { ...epicInput, title: 'Second' })
  const issue = await createCard(tx, ownerId, main!.id, issueInput)
  const done = await createCard(tx, ownerId, main!.id, { ...issueInput, title: 'Completed issue' })
  const task = await createTask(tx, ownerId, issue.key, { title: 'Subtask' })
  await updateCard(tx, ownerId, done.key, { status: 'done' })
  await updateCardEpic(tx, ownerId, done.key, { epicKey: epic.key })

  const assigned = await updateCardEpic(tx, ownerId, issue.key, { epicKey: epic.key })
  expect(assigned).toMatchObject({ epic: { key: epic.key, title: epic.title }, backlogSection: issue.backlogSection, rank: issue.rank, status: issue.status, parentCardId: null, tasks: [{ key: task.key, parentCardId: issue.id, rank: task.rank }] })
  await updateCardEpic(tx, ownerId, issue.key, { epicKey: epic.key })
  await expect(getCard(tx, epic.key, ownerId)).resolves.toMatchObject({
    tasks: [], issues: [{ key: issue.key, status: 'todo' }, { key: done.key, status: 'done' }]
  })

  await expect(updateCardEpic(tx, ownerId, issue.key, { epicKey: otherEpic.key })).resolves.toMatchObject({ epic: { key: otherEpic.key } })
  await expect(getCard(tx, epic.key, ownerId)).resolves.toMatchObject({ issues: [{ key: done.key }] })
  await expect(updateCardEpic(tx, ownerId, issue.key, { epicKey: null })).resolves.toMatchObject({ epic: null })
  await expect(getCard(tx, otherEpic.key, ownerId)).resolves.toMatchObject({ issues: [] })

  const events = await tx.select({ type: domainEvent.type, payload: domainEvent.payload }).from(domainEvent).where(eq(domainEvent.aggregateId, issue.id))
  const updates = events.filter(event => event.type === 'card.updated').map(event => event.payload)
  expect(updates).toHaveLength(3)
  expect(updates).toEqual(expect.arrayContaining([
    { key: issue.key, previous: { epicKey: null }, changes: { epicKey: epic.key } },
    { key: issue.key, previous: { epicKey: epic.key }, changes: { epicKey: otherEpic.key } },
    { key: issue.key, previous: { epicKey: otherEpic.key }, changes: { epicKey: null } }
  ]))
}))

test('rejects unauthorized and invalid epic membership without saving it', () => withProjects(async (tx, ownerId, foreignOwnerId, [main, other, foreign]) => {
  const epic = await createEpic(tx, ownerId, main!.id, epicInput)
  const otherEpic = await createEpic(tx, ownerId, other!.id, epicInput)
  const foreignEpic = await createEpic(tx, foreignOwnerId, foreign!.id, epicInput)
  const issue = await createCard(tx, ownerId, main!.id, issueInput)
  const task = await createTask(tx, ownerId, issue.key, { title: 'Subtask' })

  await expect(updateCardEpic(tx, foreignOwnerId, issue.key, { epicKey: epic.key })).rejects.toThrow('Card not found')
  for (const key of [otherEpic.key, foreignEpic.key, issue.key, task.key, 'EA-999']) {
    await expect(updateCardEpic(tx, ownerId, issue.key, { epicKey: key })).rejects.toThrow('Epic not found in this project')
  }
  for (const key of [epic.key, task.key]) {
    await expect(updateCardEpic(tx, ownerId, key, { epicKey: epic.key })).rejects.toThrow('Only issues')
  }
  await expect(getCard(tx, issue.key, ownerId)).resolves.toMatchObject({ epic: null })
  await expect(getCard(tx, epic.key, foreignOwnerId)).resolves.toBeUndefined()
}))

test('database rejects cross-project epic links and membership on non-issues', () => withProjects(async (tx, ownerId, _foreignOwnerId, [main, other]) => {
  const epic = await createEpic(tx, ownerId, main!.id, epicInput)
  const otherEpic = await createEpic(tx, ownerId, other!.id, epicInput)
  const issue = await createCard(tx, ownerId, main!.id, issueInput)
  const task = await createTask(tx, ownerId, issue.key, { title: 'Subtask' })

  for (const [source, target, constraint] of [
    [issue, otherEpic, 'card_project_id_epic_id_fk'],
    [issue, issue, 'card_epic_membership_valid'],
    [epic, epic, 'card_epic_membership_valid'],
    [task, epic, 'card_epic_membership_valid']
  ] as const) {
    await expect(tx.transaction(async savepoint => savepoint.update(card).set({ epicId: target.id }).where(eq(card.id, source.id))))
      .rejects.toMatchObject({ cause: { constraint } })
  }
}))
