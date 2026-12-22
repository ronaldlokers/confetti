import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { createDefaultSections, completeSprint, setProjectMode, setSectionType, startSprint } from '#server/services/projects/sections'
import { getProject } from '#server/services/projects/get-project'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { ArchivedCardError, CardNotArchivableError, setCardArchived } from './archive-card'
import { createCard, createEpic } from './create-card'
import { createComment } from './create-comment'
import { createTask } from './create-task'
import { deleteCard } from './delete-card'
import { getCard } from './get-card'
import { listBacklogCards } from './list-backlog-cards'
import { listBoardCards } from './list-board-cards'
import { listCardEvents } from './list-card-events'
import { listEpics } from './list-epics'
import { moveCard } from './move-card'
import { updateCard } from './update-card'
import { updateCardEpic } from './update-card-epic'

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl) throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
const database = createDatabase(databaseUrl)
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => database.$client.end())

async function inProject(run: (tx: Tx, ownerId: string, projectId: string) => Promise<void>) {
  try {
    await database.transaction(async (tx) => {
      const ownerId = randomUUID()
      await tx.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const [created] = await tx.insert(project).values({ ownerId, name: 'Confetti', prefix: randomPrefix() }).returning()
      await syncProjectOwners(tx)
      await createDefaultSections(tx, created!.id)
      await run(tx, ownerId, created!.id)
      tx.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
}

const randomPrefix = () => Array.from({ length: 4 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('')
const eventsOf = (tx: Tx, aggregateId: string, type: string) => tx.select().from(domainEvent)
  .where(and(eq(domainEvent.aggregateId, aggregateId), eq(domainEvent.type, type)))
const archivedOf = async (tx: Tx, id: string) => (await tx.select({ archivedAt: card.archivedAt }).from(card).where(eq(card.id, id)))[0]!.archivedAt

test('archiving an issue archives its tasks once, records who did it and leaves tasks alone', () => inProject(async (tx, ownerId, projectId) => {
  const issue = await createCard(tx, ownerId, projectId, { title: 'Old', description: null, backlogSection: 'refined' })
  const first = await createTask(tx, ownerId, issue.key, { title: 'One' })
  const second = await createTask(tx, ownerId, issue.key, { title: 'Two' })

  await setCardArchived(tx, ownerId, issue.key, true)
  await setCardArchived(tx, ownerId, issue.key, true)

  expect(await archivedOf(tx, issue.id)).toBeInstanceOf(Date)
  expect(await archivedOf(tx, first.id)).toBeInstanceOf(Date)
  expect(await archivedOf(tx, second.id)).toBeInstanceOf(Date)
  const events = await eventsOf(tx, issue.id, 'card.archived')
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({ actorId: ownerId, payload: { key: issue.key, taskKeys: [first.key, second.key] } })
  expect(await getCard(tx, issue.key, ownerId)).toMatchObject({ archivedAt: expect.any(Date), archivedBy: { name: 'Owner' } })

  await expect(setCardArchived(tx, ownerId, first.key, false)).rejects.toBeInstanceOf(CardNotArchivableError)
}))

test('an archived issue leaves the backlog, board, counts and epic progress, and the archived list shows it', () => inProject(async (tx, ownerId, projectId) => {
  const epic = await createEpic(tx, ownerId, projectId, { title: 'Epic', description: null })
  const kept = await createCard(tx, ownerId, projectId, { title: 'Kept', description: null, backlogSection: 'ready', epicKey: epic.key })
  const gone = await createCard(tx, ownerId, projectId, { title: 'Gone', description: null, backlogSection: 'ready', epicKey: epic.key })

  await setCardArchived(tx, ownerId, gone.key, true)

  expect((await listBacklogCards(tx, projectId, ownerId))!.map(item => item.key)).toEqual([kept.key])
  expect((await listBoardCards(tx, projectId, ownerId))!.map(item => item.key)).toEqual([kept.key])
  expect((await listBacklogCards(tx, projectId, ownerId, { archived: true }))!.map(item => item.key)).toEqual([gone.key])
  expect(await getProject(tx, projectId, ownerId)).toMatchObject({ openIssues: 1 })
  expect((await listEpics(tx, projectId, ownerId))![0]).toMatchObject({ issueCount: 1 })
  expect((await getCard(tx, epic.key, ownerId))!.issues.map(item => item.key)).toEqual([kept.key])
}))

test('an archived issue and its tasks are read-only, but can still be deleted', () => inProject(async (tx, ownerId, projectId) => {
  const issue = await createCard(tx, ownerId, projectId, { title: 'Frozen', description: null, backlogSection: 'inbox' })
  const task = await createTask(tx, ownerId, issue.key, { title: 'Task' })
  const epic = await createEpic(tx, ownerId, projectId, { title: 'Epic', description: null })
  await setCardArchived(tx, ownerId, issue.key, true)

  const attempts = [
    () => updateCard(tx, ownerId, issue.key, { title: 'Changed' }),
    () => updateCard(tx, ownerId, task.key, { status: 'done' }),
    () => moveCard(tx, ownerId, issue.key, { backlogSection: 'ready', beforeCardKey: null }),
    () => updateCardEpic(tx, ownerId, issue.key, { epicKey: epic.key }),
    () => createTask(tx, ownerId, issue.key, { title: 'More' }),
    () => createComment(tx, ownerId, issue.key, 'Hello'),
    () => deleteCard(tx, ownerId, task.key)
  ]
  for (const attempt of attempts) await expect(attempt()).rejects.toBeInstanceOf(ArchivedCardError)

  await deleteCard(tx, ownerId, issue.key)
  expect(await getCard(tx, issue.key, ownerId)).toBeUndefined()
}))

test('restoring puts the issue back in its section and rank and shows both steps in its timeline', () => inProject(async (tx, ownerId, projectId) => {
  const issue = await createCard(tx, ownerId, projectId, { title: 'Back', description: null, backlogSection: 'refined' })
  const task = await createTask(tx, ownerId, issue.key, { title: 'Task' })
  await setCardArchived(tx, ownerId, issue.key, true)

  const restored = await setCardArchived(tx, ownerId, issue.key, false)

  expect(restored).toMatchObject({ backlogSection: 'refined', rank: issue.rank, archivedAt: null })
  expect(await archivedOf(tx, task.id)).toBeNull()
  expect(await eventsOf(tx, issue.id, 'card.restored')).toMatchObject([{ payload: { key: issue.key, backlogSection: 'refined' } }])
  const types = (await listCardEvents(tx, issue.key, ownerId))!.map(event => event.type)
  expect(types.slice(0, 2)).toEqual(['card.restored', 'card.archived'])
  expect(await getCard(tx, issue.key, ownerId)).toMatchObject({ archivedAt: null, archivedBy: null })
}))

test('an unfinished issue archived in a sprint that was completed is restored to the Inbox, a done one stays', () => inProject(async (tx, ownerId, projectId) => {
  await setProjectMode(tx, ownerId, projectId, { mode: 'sprints' })
  await setSectionType(tx, ownerId, projectId, 'ready', { type: 'sprint' })
  await startSprint(tx, ownerId, projectId, 'ready', { endDate: '2099-12-26' })
  const open = await createCard(tx, ownerId, projectId, { title: 'Open', description: null, backlogSection: 'ready' })
  const done = await createCard(tx, ownerId, projectId, { title: 'Done', description: null, backlogSection: 'ready' })
  await updateCard(tx, ownerId, done.key, { status: 'done' })
  await setCardArchived(tx, ownerId, open.key, true)
  await setCardArchived(tx, ownerId, done.key, true)

  // The archived open issue is not carried over: it stays behind in the past sprint.
  await expect(completeSprint(tx, ownerId, projectId, 'ready', {})).resolves.toMatchObject({ movedCards: 0 })

  expect(await setCardArchived(tx, ownerId, open.key, false)).toMatchObject({ backlogSection: 'inbox' })
  expect(await setCardArchived(tx, ownerId, done.key, false)).toMatchObject({ backlogSection: 'ready' })
}))

test('an archived epic leaves the epics list, keeps its issues, refuses new links and edits, and restores', () => inProject(async (tx, ownerId, projectId) => {
  const epic = await createEpic(tx, ownerId, projectId, { title: 'Epic', description: null })
  const linked = await createCard(tx, ownerId, projectId, { title: 'Linked', description: null, backlogSection: 'ready', epicKey: epic.key })
  const other = await createCard(tx, ownerId, projectId, { title: 'Other', description: null, backlogSection: 'ready' })

  await setCardArchived(tx, ownerId, epic.key, true)
  await setCardArchived(tx, ownerId, epic.key, true)

  expect(await eventsOf(tx, epic.id, 'card.archived')).toHaveLength(1)
  expect(await listEpics(tx, projectId, ownerId)).toEqual([])
  expect((await listEpics(tx, projectId, ownerId, true))!.map(item => item.key)).toEqual([epic.key])
  expect(await getCard(tx, linked.key, ownerId)).toMatchObject({ status: 'todo', backlogSection: 'ready', rank: linked.rank, epic: { key: epic.key } })
  await expect(updateCardEpic(tx, ownerId, other.key, { epicKey: epic.key })).rejects.toMatchObject({ message: 'Epic is archived' })
  await expect(createCard(tx, ownerId, projectId, { title: 'New', description: null, backlogSection: 'inbox', epicKey: epic.key })).rejects.toMatchObject({ message: 'Epic is archived' })
  await expect(updateCardEpic(tx, ownerId, linked.key, { epicKey: epic.key })).resolves.toMatchObject({ epic: { key: epic.key } })
  await expect(updateCard(tx, ownerId, epic.key, { title: 'Changed' })).rejects.toBeInstanceOf(ArchivedCardError)

  await setCardArchived(tx, ownerId, epic.key, false)

  expect((await listEpics(tx, projectId, ownerId))!.map(item => item.key)).toEqual([epic.key])
  expect(await eventsOf(tx, epic.id, 'card.restored')).toHaveLength(1)
  await expect(updateCardEpic(tx, ownerId, other.key, { epicKey: epic.key })).resolves.toMatchObject({ epic: { key: epic.key } })
}))
