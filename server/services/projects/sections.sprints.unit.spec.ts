import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, asc, eq, sql } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { createCard } from '../cards/create-card'
import { moveBacklogCards } from '../cards/move-backlog-cards'
import { moveCard } from '../cards/move-card'
import { updateCard } from '../cards/update-card'
import { listBoardCards } from '../cards/list-board-cards'
import { createProject } from './create-project'
import { addSection, completeSprint, SectionDestinationError, SectionNotFoundError, deleteSection, listSections, moveSection, SectionPinnedError, SectionProtectedError, setBoardSection, setProjectMode, setSectionType, SprintRuleError, startSprint } from './sections'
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

async function inRolledBackTransaction(run: (transaction: DatabaseTransaction, ownerId: string, projectId: string) => Promise<void>) {
  try {
    await database.transaction(async (transaction) => {
      const ownerId = randomUUID()
      await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
      const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })
      await run(transaction, ownerId, created.id)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
}

const eventsOf = (transaction: DatabaseTransaction, projectId: string, type: string) =>
  transaction.select().from(domainEvent).where(and(eq(domainEvent.projectId, projectId), eq(domainEvent.type, type)))
const order = async (transaction: DatabaseTransaction, projectId: string) =>
  (await listSections(transaction, projectId, (await transaction.select({ id: project.ownerId }).from(project).where(eq(project.id, projectId)))[0]!.id))!.map(item => item.key)
const modeOf = async (transaction: DatabaseTransaction, projectId: string) =>
  (await transaction.select({ mode: project.mode }).from(project).where(eq(project.id, projectId)))[0]!.mode
const sprints = (transaction: DatabaseTransaction, ownerId: string, projectId: string) => setProjectMode(transaction, ownerId, projectId, { mode: 'sprints' })

test('migration defaults: existing project and section rows are kanban and lists', async () => {
  await inRolledBackTransaction(async (transaction, ownerId) => {
    const { rows: [old] } = await transaction.execute(sql`insert into project (owner_id, name, prefix) values (${ownerId}, 'Old', 'OLD') returning id, mode`)
    expect(old).toMatchObject({ mode: 'kanban' })
    const { rows: [row] } = await transaction.execute(sql`insert into section (project_id, key, name, position) values (${old!.id}, 'x', 'X', 0) returning type, sprint_state`)
    expect(row).toEqual({ type: 'list', sprint_state: null })
  })
})

test('a new project is kanban with three lists', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    expect(await modeOf(transaction, projectId)).toBe('kanban')
    expect((await listSections(transaction, projectId, ownerId))!.map(item => [item.key, item.type, item.sprintState])).toEqual([
      ['ready', 'list', null], ['refined', 'list', null], ['inbox', 'list', null]
    ])
  })
})

test('the database refuses a list with a sprint state, a sprint without one, and an unknown mode', async () => {
  await inRolledBackTransaction(async (transaction, _ownerId, projectId) => {
    const insert = (type: string, state: string | null) => transaction.transaction(inner =>
      inner.execute(sql`insert into section (project_id, key, name, position, type, sprint_state) values (${projectId}, ${randomUUID()}, 'S', 9, ${type}, ${state})`))
    await expect(insert('list', 'planned')).rejects.toThrow()
    await expect(insert('sprint', null)).rejects.toThrow()
    await expect(transaction.transaction(inner => inner.execute(sql`update project set mode = 'scrum' where id = ${projectId}`))).rejects.toThrow()
    await expect(insert('sprint', 'planned')).resolves.toBeDefined()
  })
})

test('switching to sprints writes project.mode_changed, switching to the same mode writes nothing, and anyone else gets undefined', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    const otherId = randomUUID()
    await transaction.insert(user).values({ id: otherId, name: 'Other', email: `${otherId}@example.com` })

    await expect(setProjectMode(transaction, ownerId, projectId, { mode: 'kanban' })).resolves.toMatchObject({ mode: 'kanban' })
    expect(await eventsOf(transaction, projectId, 'project.mode_changed')).toHaveLength(0)

    await expect(setProjectMode(transaction, otherId, projectId, { mode: 'sprints' })).resolves.toBeUndefined()
    expect(await modeOf(transaction, projectId)).toBe('kanban')

    const result = await sprints(transaction, ownerId, projectId)
    expect(result).toMatchObject({ mode: 'sprints', boardSectionKey: 'ready' })
    expect(result!.items.map(item => item.key)).toEqual(['ready', 'refined', 'inbox'])
    expect(await modeOf(transaction, projectId)).toBe('sprints')
    const [changed] = await eventsOf(transaction, projectId, 'project.mode_changed')
    expect(changed).toMatchObject({ actorId: ownerId, aggregateType: 'project', aggregateId: projectId, version: 1, payload: { previousMode: 'kanban', mode: 'sprints' } })
    await expect(sprints(transaction, ownerId, projectId)).resolves.toMatchObject({ mode: 'sprints' })
    expect(await eventsOf(transaction, projectId, 'project.mode_changed')).toHaveLength(1)
  })
})

test('an unknown mode is a validation error', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    await expect(setProjectMode(transaction, ownerId, projectId, { mode: 'scrum' as never })).rejects.toThrow()
    expect(await modeOf(transaction, projectId)).toBe('kanban')
  })
})

test('going back to kanban keeps the planned sprints, puts the feed section on top again, and is refused while a sprint is active', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    await sprints(transaction, ownerId, projectId)
    const planned = (await addSection(transaction, ownerId, projectId, { name: 'Sprint 1', type: 'sprint' }))!
    // Nothing is pinned in sprint mode: the sprint can go above Ready.
    await moveSection(transaction, ownerId, projectId, planned.key, { beforeKey: 'ready' })
    expect(await order(transaction, projectId)).toEqual([planned.key, 'ready', 'refined', 'inbox'])

    await expect(setProjectMode(transaction, ownerId, projectId, { mode: 'kanban' })).resolves.toMatchObject({ mode: 'kanban' })
    expect(await order(transaction, projectId)).toEqual(['ready', planned.key, 'refined', 'inbox'])
    expect((await listSections(transaction, projectId, ownerId))!.find(item => item.key === planned.key)).toMatchObject({ type: 'sprint', sprintState: 'planned' })
    expect((await eventsOf(transaction, projectId, 'project.mode_changed')).map(item => item.payload)).toEqual(expect.arrayContaining([
      { previousMode: 'kanban', mode: 'sprints' }, { previousMode: 'sprints', mode: 'kanban' }
    ]))

    // An active sprint (CF-470 starts them) blocks the switch and leaves everything as it was.
    await sprints(transaction, ownerId, projectId)
    await transaction.update(section).set({ sprintState: 'active' }).where(and(eq(section.projectId, projectId), eq(section.key, planned.key)))
    await expect(setProjectMode(transaction, ownerId, projectId, { mode: 'kanban' })).rejects.toBeInstanceOf(SprintRuleError)
    expect(await modeOf(transaction, projectId)).toBe('sprints')
    expect(await eventsOf(transaction, projectId, 'project.mode_changed')).toHaveLength(3)
  })
})

test('going back to kanban after the feed section was deleted in sprint mode falls back to the first section', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    await sprints(transaction, ownerId, projectId)
    // Sprint mode does not protect the stored feed section.
    await deleteSection(transaction, ownerId, projectId, 'ready', { destinationKey: 'inbox' })
    await expect(setProjectMode(transaction, ownerId, projectId, { mode: 'kanban' })).resolves.toMatchObject({ mode: 'kanban', boardSectionKey: 'refined' })
    expect((await transaction.select({ key: project.boardSectionKey }).from(project).where(eq(project.id, projectId)))[0]!.key).toBe('refined')
  })
})

test('sprint mode: sections are added as lists or planned sprints, and a kanban project refuses sprints', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    await expect(addSection(transaction, ownerId, projectId, { name: 'Sprint 1', type: 'sprint' })).rejects.toBeInstanceOf(SprintRuleError)
    expect(await order(transaction, projectId)).toHaveLength(3)
    expect(await eventsOf(transaction, projectId, 'section.created')).toHaveLength(0)
    await expect(addSection(transaction, ownerId, projectId, { name: 'Ideas', type: 'list' })).resolves.toMatchObject({ type: 'list', sprintState: null })

    await sprints(transaction, ownerId, projectId)
    const planned = await addSection(transaction, ownerId, projectId, { name: 'Sprint 1', type: 'sprint' })
    const list = await addSection(transaction, ownerId, projectId, { name: 'Later' })
    expect(planned).toMatchObject({ name: 'Sprint 1', type: 'sprint', sprintState: 'planned' })
    expect(list).toMatchObject({ type: 'list', sprintState: null })
    // Same-millisecond events have no stable order.
    const created = (await eventsOf(transaction, projectId, 'section.created')).map(item => item.payload)
    expect(created).toHaveLength(3)
    expect(created).toEqual(expect.arrayContaining([
      { key: planned!.key, name: 'Sprint 1', type: 'sprint' },
      { key: list!.key, name: 'Later' }
    ]))
  })
})

test('changing a section type writes section.type_changed; the same type, Inbox, kanban projects and strangers change nothing', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    const otherId = randomUUID()
    await transaction.insert(user).values({ id: otherId, name: 'Other', email: `${otherId}@example.com` })
    const type = (key: string, value: 'list' | 'sprint', actor = ownerId) => setSectionType(transaction, actor, projectId, key, { type: value })
    const state = async (key: string) => (await transaction.select({ type: section.type, state: section.sprintState }).from(section).where(and(eq(section.projectId, projectId), eq(section.key, key))))[0]

    // Kanban: no sprints.
    await expect(type('refined', 'sprint')).rejects.toBeInstanceOf(SprintRuleError)
    expect(await state('refined')).toEqual({ type: 'list', state: null })

    await sprints(transaction, ownerId, projectId)
    await expect(type('inbox', 'sprint')).rejects.toThrow('Inbox can\'t be a sprint')
    expect(await state('inbox')).toEqual({ type: 'list', state: null })
    await expect(type('refined', 'sprint', otherId)).resolves.toBeUndefined()
    await expect(type('nope', 'sprint')).resolves.toBeUndefined()
    expect(await eventsOf(transaction, projectId, 'section.type_changed')).toHaveLength(0)

    await expect(type('refined', 'sprint')).resolves.toMatchObject({ key: 'refined', type: 'sprint', sprintState: 'planned' })
    expect(await state('refined')).toEqual({ type: 'sprint', state: 'planned' })
    await expect(type('refined', 'sprint')).resolves.toMatchObject({ type: 'sprint' })
    expect(await eventsOf(transaction, projectId, 'section.type_changed')).toHaveLength(1)

    await expect(type('refined', 'list')).resolves.toMatchObject({ type: 'list', sprintState: null })
    expect(await state('refined')).toEqual({ type: 'list', state: null })
    const events = await eventsOf(transaction, projectId, 'section.type_changed')
    expect(events.map(item => item.payload)).toEqual(expect.arrayContaining([
      { key: 'refined', name: 'Refined', previousType: 'list', type: 'sprint' },
      { key: 'refined', name: 'Refined', previousType: 'sprint', type: 'list' }
    ]))
    expect(events[0]).toMatchObject({ actorId: ownerId, aggregateType: 'section', aggregateId: 'refined', version: 1 })

    // A sprint that has started cannot go back to a list.
    await type('refined', 'sprint')
    await transaction.update(section).set({ sprintState: 'active' }).where(and(eq(section.projectId, projectId), eq(section.key, 'refined')))
    await expect(type('refined', 'list')).rejects.toBeInstanceOf(SprintRuleError)
    expect(await state('refined')).toEqual({ type: 'sprint', state: 'active' })
  })
})

test('sprint mode has no feed section: nothing is pinned or protected until a sprint is active, and the board cannot be pointed at a section', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    await sprints(transaction, ownerId, projectId)
    await expect(setBoardSection(transaction, ownerId, projectId, { sectionKey: 'refined' })).rejects.toBeInstanceOf(SprintRuleError)
    await expect(moveSection(transaction, ownerId, projectId, 'ready', { beforeKey: null })).resolves.toBeDefined()
    expect(await order(transaction, projectId)).toEqual(['refined', 'inbox', 'ready'])

    const active = (await addSection(transaction, ownerId, projectId, { name: 'Sprint 1', type: 'sprint' }))!
    await transaction.update(section).set({ sprintState: 'active' }).where(and(eq(section.projectId, projectId), eq(section.key, active.key)))
    // The active sprint is the pinned one now, and cannot be deleted.
    await expect(moveSection(transaction, ownerId, projectId, active.key, { beforeKey: null })).rejects.toBeInstanceOf(SectionPinnedError)
    await expect(deleteSection(transaction, ownerId, projectId, active.key, {})).rejects.toBeInstanceOf(SectionProtectedError)
    await expect(deleteSection(transaction, ownerId, projectId, 'ready', { destinationKey: 'inbox' })).resolves.toBeDefined()
  })
})

test('the board of a sprint project is empty without an active sprint, and shows the active sprint\'s cards', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    await transaction.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Ready one', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Refined one', backlogSection: 'refined' }
    ])
    const keys = async () => (await listBoardCards(transaction, projectId, ownerId))!.map(item => item.key)

    expect(await keys()).toEqual(['CF-1'])
    await sprints(transaction, ownerId, projectId)
    expect(await keys()).toEqual([])
    // A planned sprint does not feed the board either.
    await setSectionType(transaction, ownerId, projectId, 'refined', { type: 'sprint' })
    expect(await keys()).toEqual([])
    await transaction.update(section).set({ sprintState: 'active' }).where(and(eq(section.projectId, projectId), eq(section.key, 'refined')))
    expect(await keys()).toEqual(['CF-2'])
    await expect(listBoardCards(transaction, projectId, randomUUID())).resolves.toBeUndefined()
  })
})

test('the sections of an owned project list their type and sprint state in order', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    await sprints(transaction, ownerId, projectId)
    await addSection(transaction, ownerId, projectId, { name: 'Sprint 1', type: 'sprint' })
    const items = await transaction.select({ key: section.key, position: section.position }).from(section).where(eq(section.projectId, projectId)).orderBy(asc(section.position))
    expect(items.map(item => item.position)).toEqual([0, 1, 2, 3])
    expect((await listSections(transaction, projectId, ownerId))!.map(item => `${item.name}:${item.type}:${item.sprintState}`)).toEqual([
      'Ready:list:null', 'Refined:list:null', 'Sprint 1:sprint:planned', 'Inbox:list:null'
    ])
  })
})

test('starting requires the owner, sprint mode, a planned sprint and a valid end date', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    const start = (endDate = '2099-12-26', actorId = ownerId) =>
      startSprint(transaction, actorId, projectId, 'ready', { endDate })
    await expect(start()).rejects.toBeInstanceOf(SprintRuleError)
    await sprints(transaction, ownerId, projectId)
    await expect(start()).rejects.toBeInstanceOf(SprintRuleError)
    await setSectionType(transaction, ownerId, projectId, 'ready', { type: 'sprint' })
    await expect(start(undefined, randomUUID())).resolves.toBeUndefined()
    await expect(start('2099-02-29')).rejects.toThrow()
    await expect(start('2000-01-01')).rejects.toBeInstanceOf(SprintRuleError)
    expect(await eventsOf(transaction, projectId, 'section.sprint_started')).toHaveLength(0)
    const result = await start()
    expect(result?.items[0]).toMatchObject({ key: 'ready', sprintState: 'active', endDate: '2099-12-26' })
    expect(await eventsOf(transaction, projectId, 'section.sprint_started')).toHaveLength(1)
    await expect(transaction.transaction(inner => inner.update(section).set({ type: 'sprint', sprintState: 'active' })
      .where(and(eq(section.projectId, projectId), eq(section.key, 'refined'))))).rejects.toMatchObject({
      cause: { constraint: 'section_one_active_sprint' }
    })
  })
})

test('completion carries unfinished issues to the top in order, preserves done cards and closes the section to writes', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    await sprints(transaction, ownerId, projectId)
    await setSectionType(transaction, ownerId, projectId, 'ready', { type: 'sprint' })
    const complete = (destinationKey?: string, actor = ownerId) =>
      completeSprint(transaction, actor, projectId, 'ready', { destinationKey })
    await expect(complete('inbox')).rejects.toBeInstanceOf(SprintRuleError)
    await startSprint(transaction, ownerId, projectId, 'ready', { endDate: '2099-12-26' })
    await transaction.insert(card).values([
      { projectId, number: 1, title: 'First', rank: 1, backlogSection: 'ready', statusId: await statusIdOf(transaction, projectId, 'in_progress') },
      { projectId, number: 2, title: 'Done', rank: 2, backlogSection: 'ready', statusId: await statusIdOf(transaction, projectId, 'done') },
      { projectId, number: 3, title: 'Second', rank: 3, backlogSection: 'ready' },
      { projectId, number: 4, title: 'Before Inbox', rank: 4, backlogSection: 'refined' },
      { projectId, number: 5, title: 'Already there', rank: 5, backlogSection: 'inbox' }
    ])
    await expect(complete('inbox', randomUUID())).resolves.toBeUndefined()
    for (const invalid of [undefined, 'ready', 'missing']) {
      await expect(complete(invalid)).rejects.toBeInstanceOf(SectionDestinationError)
    }
    expect(await eventsOf(transaction, projectId, 'section.sprint_completed')).toHaveLength(0)
    await expect(complete('inbox')).resolves.toMatchObject({ movedCards: 2 })
    expect(await order(transaction, projectId)).toEqual(['refined', 'inbox'])
    const rows = await transaction.select().from(card).where(eq(card.projectId, projectId)).orderBy(card.rank)
    expect(rows.filter(item => item.backlogSection === 'inbox').map(item => item.number)).toEqual([1, 3, 5])
    expect(rows.find(item => item.number === 1)?.statusId).toBe(await statusIdOf(transaction, projectId, 'in_progress'))
    expect(rows.find(item => item.number === 2)?.backlogSection).toBe('ready')
    expect(await listBoardCards(transaction, projectId, ownerId)).toEqual([])
    expect(await eventsOf(transaction, projectId, 'card.moved')).toHaveLength(2)
    expect(await eventsOf(transaction, projectId, 'section.sprint_completed')).toHaveLength(1)
    await expect(complete('inbox')).resolves.toBeUndefined()
    await expect(createCard(transaction, ownerId, projectId, { title: 'Late', description: null, backlogSection: 'ready' })).rejects.toBeInstanceOf(SectionNotFoundError)
    await expect(moveCard(transaction, ownerId, 'CF-1', { backlogSection: 'ready', beforeCardKey: null })).rejects.toBeInstanceOf(SectionNotFoundError)
    await expect(moveBacklogCards(transaction, ownerId, projectId, { fromSection: 'inbox', toSection: 'ready', cardKeys: ['CF-1'] })).rejects.toBeInstanceOf(SectionNotFoundError)
    await expect(updateCard(transaction, ownerId, 'CF-2', { title: 'Still done' })).resolves.toMatchObject({ backlogSection: 'ready' })
    await expect(updateCard(transaction, ownerId, 'CF-2', { status: 'todo' })).resolves.toMatchObject({ backlogSection: 'inbox', status: 'todo' })
  })
})

test('an all-done sprint needs no destination and reopening via a position change goes to Inbox', async () => {
  await inRolledBackTransaction(async (transaction, ownerId, projectId) => {
    await sprints(transaction, ownerId, projectId)
    await setSectionType(transaction, ownerId, projectId, 'ready', { type: 'sprint' })
    await startSprint(transaction, ownerId, projectId, 'ready', { endDate: '2099-12-26' })
    await transaction.insert(card).values({ projectId, number: 1, title: 'Done', rank: 1, backlogSection: 'ready', statusId: await statusIdOf(transaction, projectId, 'done') })
    await expect(completeSprint(transaction, ownerId, projectId, 'ready', {})).resolves.toMatchObject({ movedCards: 0 })
    const [past] = await transaction.select().from(section).where(and(eq(section.projectId, projectId), eq(section.key, 'ready')))
    expect(past).toMatchObject({ sprintState: 'completed', completedAt: expect.any(Date), deletedAt: null })
    await expect(moveCard(transaction, ownerId, 'CF-1', { backlogSection: 'refined', beforeCardKey: null, status: 'in_progress' }))
      .resolves.toMatchObject({ backlogSection: 'inbox', status: 'in_progress' })
  })
})
