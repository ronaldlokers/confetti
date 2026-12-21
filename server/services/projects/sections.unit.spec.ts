import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { section } from '#server/database/schema/section'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { and, eq, sql } from 'drizzle-orm'
import { createProject } from './create-project'
import { project } from '#server/database/schema/project'
import { moveBacklogCards } from '../cards/move-backlog-cards'
import { moveCard } from '../cards/move-card'
import { createCard } from '../cards/create-card'
import { addSection, deleteSection, listDeletedSections, listSections, moveSection, renameSection, SectionDestinationError, SectionNotFoundError, SectionPinnedError, SectionPositionTargetNotFoundError, SectionProtectedError, sectionPositions, setBoardSection } from './sections'
import { uniquePrefix } from '~~/test/helpers/prefix'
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

async function createOwner(transaction: DatabaseTransaction) {
  const id = randomUUID()
  await transaction.insert(user).values({ id, name: 'Owner', email: `${id}@example.com` })
  return id
}

test('lists the sections of an owned project by position, and nothing for anyone else', async () => {
  try {
    await database.transaction(async (transaction) => {
      const ownerId = await createOwner(transaction)
      const otherId = await createOwner(transaction)
      const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })
      const extra = randomUUID()
      // Inserted last but positioned first, so the order cannot be the insertion order.
      await transaction.insert(section).values({ projectId: created.id, key: extra, name: 'Sprint 1', position: -1 })

      await expect(listSections(transaction, created.id, ownerId)).resolves.toEqual([
        { key: extra, name: 'Sprint 1', position: -1, type: 'list', sprintState: null, startDate: null, endDate: null },
        { key: 'ready', name: 'Ready', position: 0, type: 'list', sprintState: null, startDate: null, endDate: null },
        { key: 'refined', name: 'Refined', position: 1, type: 'list', sprintState: null, startDate: null, endDate: null },
        { key: 'inbox', name: 'Inbox', position: 2, type: 'list', sprintState: null, startDate: null, endDate: null }
      ])
      await expect(listSections(transaction, created.id, otherId)).resolves.toBeUndefined()
      await expect(listSections(transaction, randomUUID(), ownerId)).resolves.toBeUndefined()
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }

  throw new Error('Test transaction was not rolled back')
})

async function inRolledBackTransaction(run: (transaction: DatabaseTransaction) => Promise<void>) {
  try {
    await database.transaction(async (transaction) => {
      await run(transaction)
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

test('adds an empty section above Inbox with a uuid key, a trimmed-name event and everything else in place', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })

    const added = await addSection(transaction as never, ownerId, created.id, { name: 'Sprint 13' })
    // Names may be repeated within a project.
    const again = await addSection(transaction as never, ownerId, created.id, { name: 'Sprint 13' })

    expect(added).toMatchObject({ name: 'Sprint 13', position: 2 })
    expect(added!.key).toMatch(/^[0-9a-f-]{36}$/)
    expect(again!.key).not.toBe(added!.key)
    expect((await listSections(transaction, created.id, ownerId))!.map(item => [item.name, item.position])).toEqual([
      ['Ready', 0], ['Refined', 1], ['Sprint 13', 2], ['Sprint 13', 3], ['Inbox', 4]
    ])
    const events = await eventsOf(transaction, created.id, 'section.created')
    expect(events).toHaveLength(2)
    expect(events).toContainEqual(expect.objectContaining({ actorId: ownerId, aggregateType: 'section', aggregateId: added!.key, payload: { key: added!.key, name: 'Sprint 13' } }))
    expect(events).toContainEqual(expect.objectContaining({ aggregateId: again!.key }))
  })
})

// A database whose domain_event insert fails, so the section writes before it must be rolled back with it.
function failingEventInsert(transaction: DatabaseTransaction) {
  return {
    transaction: <T>(run: (inner: DatabaseTransaction) => Promise<T>) => transaction.transaction(inner => run(new Proxy(inner, {
      get: (target, property, receiver) => property === 'insert'
        ? (table: unknown) => {
            if (table === domainEvent) throw new Error('event insert failed')
            return target.insert(table as never)
          }
        : Reflect.get(target, property, receiver)
    })))
  } as never
}

test('writes nothing when the event cannot be written', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })

    await expect(addSection(failingEventInsert(transaction), ownerId, created.id, { name: 'Sprint' })).rejects.toThrow('event insert failed')
    await expect(renameSection(failingEventInsert(transaction), ownerId, created.id, 'inbox', { name: 'Triage' })).rejects.toThrow('event insert failed')
    expect(await listSections(transaction, created.id, ownerId)).toEqual([
      { key: 'ready', name: 'Ready', position: 0, type: 'list', sprintState: null, startDate: null, endDate: null },
      { key: 'refined', name: 'Refined', position: 1, type: 'list', sprintState: null, startDate: null, endDate: null },
      { key: 'inbox', name: 'Inbox', position: 2, type: 'list', sprintState: null, startDate: null, endDate: null }
    ])
  })
})

test('does not add or rename anything for a project of someone else', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const otherId = await createOwner(transaction)
    const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })

    await expect(addSection(transaction as never, otherId, created.id, { name: 'Sprint' })).resolves.toBeUndefined()
    await expect(renameSection(transaction as never, otherId, created.id, 'inbox', { name: 'Triage' })).resolves.toBeUndefined()
    await expect(renameSection(transaction as never, ownerId, created.id, 'missing', { name: 'Triage' })).resolves.toBeUndefined()
    expect((await listSections(transaction, created.id, ownerId))!.map(item => item.name)).toEqual(['Ready', 'Refined', 'Inbox'])
    expect(await transaction.select().from(domainEvent).where(and(eq(domainEvent.projectId, created.id), eq(domainEvent.aggregateType, 'section')))).toEqual([])
  })
})

test('renames only the name: key, position and cards stay, and the event holds the previous name', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })
    await transaction.insert(card).values([
      { projectId: created.id, number: 1, rank: 1, title: 'One', backlogSection: 'inbox' },
      { projectId: created.id, number: 2, rank: 2, title: 'Two', backlogSection: 'inbox' }
    ])

    const renamed = await renameSection(transaction as never, ownerId, created.id, 'inbox', { name: 'Triage' })

    expect(renamed).toEqual({ key: 'inbox', name: 'Triage', position: 2, type: 'list', sprintState: null, startDate: null, endDate: null })
    expect(await listSections(transaction, created.id, ownerId)).toEqual([
      { key: 'ready', name: 'Ready', position: 0, type: 'list', sprintState: null, startDate: null, endDate: null },
      { key: 'refined', name: 'Refined', position: 1, type: 'list', sprintState: null, startDate: null, endDate: null },
      { key: 'inbox', name: 'Triage', position: 2, type: 'list', sprintState: null, startDate: null, endDate: null }
    ])
    const cards = await transaction.select({ number: card.number, section: card.backlogSection, rank: card.rank }).from(card).where(eq(card.projectId, created.id))
    expect(cards.toSorted((a, b) => a.rank - b.rank)).toEqual([
      { number: 1, section: 'inbox', rank: 1 },
      { number: 2, section: 'inbox', rank: 2 }
    ])
    expect(await eventsOf(transaction, created.id, 'section.renamed')).toEqual([
      expect.objectContaining({ actorId: ownerId, aggregateType: 'section', aggregateId: 'inbox', payload: { key: 'inbox', name: 'Triage', previousName: 'Inbox' } })
    ])

    // The same name again changes nothing and writes no second event.
    await renameSection(transaction as never, ownerId, created.id, 'inbox', { name: 'Triage' })
    expect(await eventsOf(transaction, created.id, 'section.renamed')).toHaveLength(1)

    // A section without cards can only keep its key by design, not because the cards pin it.
    await renameSection(transaction as never, ownerId, created.id, 'refined', { name: 'Planned' })
    expect((await listSections(transaction, created.id, ownerId))!.map(item => item.key)).toEqual(['ready', 'refined', 'inbox'])
  })
})

test('trims the name and answers a validation error for a blank or too long one', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })

    await expect(renameSection(transaction as never, ownerId, created.id, 'inbox', { name: '  Triage  ' })).resolves.toMatchObject({ name: 'Triage' })
    for (const name of ['', '   ', 'a'.repeat(51)]) {
      await expect(addSection(transaction as never, ownerId, created.id, { name })).rejects.toThrow()
    }
    await expect(addSection(transaction as never, ownerId, created.id, { name: 'a'.repeat(50) })).resolves.toBeDefined()
  })
})

const keys = async (transaction: DatabaseTransaction | typeof database, projectId: string, ownerId: string) =>
  (await listSections(transaction, projectId, ownerId))!.map(item => `${item.position}:${item.key}`)
const cardOrder = async (transaction: DatabaseTransaction | typeof database, projectId: string) =>
  (await transaction.select({ number: card.number, section: card.backlogSection, rank: card.rank }).from(card)
    .where(eq(card.projectId, projectId)).orderBy(card.rank)).map(item => `${item.number}@${item.section}:${item.rank}`)

async function seedMoveProject(transaction: DatabaseTransaction | typeof database, ownerId: string, prefix = 'CF') {
  const created = await createProject(transaction as never, ownerId, { name: 'Confetti', prefix })
  const extra = randomUUID()
  await transaction.insert(section).values({ projectId: created.id, key: extra, name: 'Sprint', position: 3 })
  // Ranks run in section order: ready, refined, inbox, then the extra section.
  await transaction.insert(card).values([
    { projectId: created.id, number: 1, rank: 1, title: 'R1', backlogSection: 'ready' },
    { projectId: created.id, number: 2, rank: 2, title: 'R2', backlogSection: 'ready' },
    { projectId: created.id, number: 3, rank: 3, title: 'F1', backlogSection: 'refined' },
    { projectId: created.id, number: 4, rank: 4, title: 'I1', backlogSection: 'inbox' },
    { projectId: created.id, number: 5, rank: 5, title: 'I2', backlogSection: 'inbox' },
    { projectId: created.id, number: 6, rank: 6, title: 'S1', backlogSection: extra }
  ])
  return { projectId: created.id, extra }
}

test('moves a section to the top, middle and bottom with contiguous positions, a single event and cards in place', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId, extra } = await seedMoveProject(transaction, ownerId)
    const move = (key: string, beforeKey: string | null) => moveSection(transaction as never, ownerId, projectId, key, { beforeKey })

    // Top (just below the section that feeds the board).
    expect((await move('inbox', 'refined'))!.map(item => item.key)).toEqual(['ready', 'inbox', 'refined', extra])
    expect(await keys(transaction, projectId, ownerId)).toEqual(['0:ready', '1:inbox', '2:refined', `3:${extra}`])
    // Cards keep their section and their order within it; ranks follow the section order.
    expect(await cardOrder(transaction, projectId)).toEqual([
      '1@ready:1', '2@ready:2', '4@inbox:3', '5@inbox:4', '3@refined:5', `6@${extra}:6`
    ])
    // Middle: above the last section.
    await move('inbox', extra)
    expect(await keys(transaction, projectId, ownerId)).toEqual(['0:ready', '1:refined', '2:inbox', `3:${extra}`])
    // Bottom.
    await move('refined', null)
    expect(await keys(transaction, projectId, ownerId)).toEqual(['0:ready', '1:inbox', `2:${extra}`, '3:refined'])
    expect(await cardOrder(transaction, projectId)).toEqual([
      '1@ready:1', '2@ready:2', '4@inbox:3', '5@inbox:4', `6@${extra}:5`, '3@refined:6'
    ])

    const events = await eventsOf(transaction, projectId, 'section.moved')
    expect(events.map(item => item.payload)).toEqual(expect.arrayContaining([
      { key: 'inbox', name: 'Inbox', previousPosition: 2, position: 1 },
      { key: 'inbox', name: 'Inbox', previousPosition: 1, position: 2 },
      { key: 'refined', name: 'Refined', previousPosition: 1, position: 3 }
    ]))
    expect(events).toHaveLength(3)
    expect(events[0]).toMatchObject({ actorId: ownerId, aggregateType: 'section', version: 1 })
    // No card events: no card moved within its section.
    expect(await eventsOf(transaction, projectId, 'card.moved')).toHaveLength(0)

    // Already in place (above its own next section, or last at the bottom) changes nothing and writes no event.
    await move('refined', null)
    await move('inbox', extra)
    expect(await eventsOf(transaction, projectId, 'section.moved')).toHaveLength(3)
  })
})

test('card moves still land in the right section after sections were reordered', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId, extra } = await seedMoveProject(transaction, ownerId)
    await moveSection(transaction as never, ownerId, projectId, 'inbox', { beforeKey: 'refined' })
    // Order is now ready (1, 2), inbox (4, 5), refined (3), sprint (6); the ranks were handed out again.

    // A boundary move across the moved sections: the first Inbox card goes up into Ready.
    await moveBacklogCards(transaction as never, ownerId, projectId, { fromSection: 'inbox', toSection: 'ready', cardKeys: ['CF-4'] })
    expect(await cardOrder(transaction, projectId)).toEqual([
      '1@ready:1', '2@ready:2', '4@ready:3', '5@inbox:4', '3@refined:5', `6@${extra}:6`
    ])
    // ...and down again, from Ready into Inbox.
    await moveBacklogCards(transaction as never, ownerId, projectId, { fromSection: 'ready', toSection: 'inbox', cardKeys: ['CF-4'] })
    expect(await cardOrder(transaction, projectId)).toEqual([
      '1@ready:1', '2@ready:2', '4@inbox:3', '5@inbox:4', '3@refined:5', `6@${extra}:6`
    ])
    // Moving up from Refined across Inbox compares the stored positions, not the old ranks.
    await moveBacklogCards(transaction as never, ownerId, projectId, { fromSection: 'refined', toSection: 'inbox', cardKeys: ['CF-3'] })
    expect(await cardOrder(transaction, projectId)).toEqual([
      '1@ready:1', '2@ready:2', '4@inbox:3', '5@inbox:4', '3@inbox:5', `6@${extra}:6`
    ])
    // A single card dropped into another section lands there, before the given card.
    await moveCard(transaction as never, ownerId, 'CF-6', { backlogSection: 'inbox', beforeCardKey: 'CF-5' })
    expect((await cardOrder(transaction, projectId)).slice(2, 5)).toEqual(['4@inbox:3', `6@inbox:4`, '5@inbox:5'])
  })
})

test('does not move a section of someone else, an unknown section, or to an unknown or own target', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const otherId = await createOwner(transaction)
    const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })
    const move = (actor: string, key: string, beforeKey: string | null) => moveSection(transaction as never, actor, created.id, key, { beforeKey })

    await expect(move(otherId, 'inbox', 'refined')).resolves.toBeUndefined()
    await expect(move(ownerId, 'nope', 'ready')).resolves.toBeUndefined()
    await expect(move(ownerId, 'inbox', 'nope')).rejects.toBeInstanceOf(SectionPositionTargetNotFoundError)
    await expect(move(ownerId, 'inbox', 'inbox')).rejects.toBeInstanceOf(SectionPositionTargetNotFoundError)
    // The section that feeds the board stays on top.
    await expect(move(ownerId, 'ready', null)).rejects.toBeInstanceOf(SectionPinnedError)
    await expect(move(ownerId, 'inbox', 'ready')).rejects.toBeInstanceOf(SectionPinnedError)
    await expect(moveSection(transaction as never, ownerId, created.id, 'inbox', { beforeKey: undefined } as never)).rejects.toThrow()
    expect(await keys(transaction, created.id, ownerId)).toEqual(['0:ready', '1:refined', '2:inbox'])
    expect(await eventsOf(transaction, created.id, 'section.moved')).toHaveLength(0)
  })
})

test('writes nothing when the event cannot be written', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId } = await seedMoveProject(transaction, ownerId)
    const before = await cardOrder(transaction, projectId)

    await expect(moveSection(failingEventInsert(transaction), ownerId, projectId, 'inbox', { beforeKey: 'refined' })).rejects.toThrow('event insert failed')
    expect(await keys(transaction, projectId, ownerId)).toEqual(['0:ready', '1:refined', '2:inbox', expect.stringMatching(/^3:/)])
    expect(await cardOrder(transaction, projectId)).toEqual(before)
  })
})

test('takes the project lock, and parallel moves leave consistent positions and ranks', async () => {
  const ownerId = randomUUID()
  await database.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
  // Committed, so a prefix of its own: a fixed one would clash with other test files running at the same time.
  const { projectId, extra } = await seedMoveProject(database, ownerId, uniquePrefix())

  try {
    // A transaction holding the project lock keeps a move waiting until it ends.
    let release!: () => void
    const held = new Promise<void>(resolve => (release = resolve))
    const holder = database.transaction(async (transaction) => {
      await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`)
      await held
    })
    await new Promise(resolve => setTimeout(resolve, 100))
    let finished = false
    const waiting = moveSection(database, ownerId, projectId, 'inbox', { beforeKey: 'refined' }).then(() => (finished = true))
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(finished).toBe(false)
    release()
    await Promise.all([holder, waiting])
    expect(finished).toBe(true)

    // Now two moves at once: whichever runs last wins, and nothing is duplicated or out of order.
    // Both change the order whichever runs first (Ready, Inbox, Refined, Sprint), so each writes an event.
    await Promise.all([
      moveSection(database, ownerId, projectId, 'refined', { beforeKey: 'inbox' }),
      moveSection(database, ownerId, projectId, extra, { beforeKey: 'inbox' })
    ])
    const sections = (await listSections(database, projectId, ownerId))!
    expect(sections.map(item => item.position)).toEqual([0, 1, 2, 3])
    expect(new Set(sections.map(item => item.key)).size).toBe(4)
    const order = sections.map(item => item.key)
    const cards = await database.select({ section: card.backlogSection, rank: card.rank }).from(card)
      .where(eq(card.projectId, projectId)).orderBy(card.rank)
    expect(cards.map(item => item.rank)).toEqual([1, 2, 3, 4, 5, 6])
    expect(cards.map(item => order.indexOf(item.section))).toEqual(cards.map(item => order.indexOf(item.section)).toSorted((a, b) => a - b))
    expect(await eventsOf(database as never, projectId, 'section.moved')).toHaveLength(3)
    expect(order[0]).toBe('ready')
  } finally {
    // Domain events are immutable; the test database cleanup bypasses that the same way.
    await database.transaction(async (transaction) => {
      await transaction.execute(sql`set local session_replication_role = replica`)
      await transaction.delete(domainEvent).where(eq(domainEvent.projectId, projectId))
      await transaction.delete(card).where(eq(card.projectId, projectId))
      await transaction.delete(section).where(eq(section.projectId, projectId))
      await transaction.delete(project).where(eq(project.id, projectId))
    })
    await database.delete(user).where(eq(user.id, ownerId))
  }
})

// Ready: 1, 2; Refined: 3; Inbox: 4, 5; Sprint (last): 6 (done), 7 (todo), 8 (an epic).
async function seedDeleteProject(transaction: DatabaseTransaction, ownerId: string) {
  const { projectId, extra } = await seedMoveProject(transaction, ownerId)
  await transaction.update(card).set({ statusId: await statusIdOf(transaction, projectId, 'done') }).where(and(eq(card.projectId, projectId), eq(card.number, 6)))
  await transaction.insert(card).values([
    { projectId, number: 7, rank: 7, title: 'S2', backlogSection: extra },
    { projectId, number: 8, rank: 8, title: 'S3 epic', type: 'epic', backlogSection: extra }
  ])
  return { projectId, extra }
}

test('deletes a section with all its cards (done ones and epics too) to the end of the destination, in order, with events', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId, extra } = await seedDeleteProject(transaction, ownerId)
    const result = await deleteSection(transaction as never, ownerId, projectId, extra, { destinationKey: 'refined' })

    expect(result!.movedCards).toBe(3)
    expect(result!.items.map(item => `${item.position}:${item.key}`)).toEqual(['0:ready', '1:refined', '2:inbox'])
    expect(await keys(transaction, projectId, ownerId)).toEqual(['0:ready', '1:refined', '2:inbox'])
    // Sprint was last, so the ranks are handed out again to stay in section order: Refined's own card first, then the moved ones in their old order; ranks follow the section order.
    expect(await cardOrder(transaction, projectId)).toEqual([
      '1@ready:1', '2@ready:2', '3@refined:3', '6@refined:4', '7@refined:5', '8@refined:6', '4@inbox:7', '5@inbox:8'
    ])
    expect(await transaction.select().from(card).where(and(eq(card.projectId, projectId), eq(card.backlogSection, extra)))).toHaveLength(0)

    const [deletedRow] = await transaction.select().from(section).where(and(eq(section.projectId, projectId), eq(section.key, extra)))
    expect(deletedRow!.deletedAt).toBeInstanceOf(Date)
    expect(await listDeletedSections(transaction, projectId)).toEqual([{ key: extra, name: 'Sprint' }])

    expect((await eventsOf(transaction, projectId, 'section.deleted')).map(item => item.payload)).toEqual([
      { key: extra, name: 'Sprint', destinationKey: 'refined', destinationName: 'Refined', movedCards: 3 }
    ])
    const moves = await eventsOf(transaction, projectId, 'card.moved')
    expect(moves.map(item => item.payload)).toEqual(expect.arrayContaining([
      { key: 'CF-6', previousBacklogSection: extra, backlogSection: 'refined', previousRank: 6, rank: 4 }
    ]))
    expect(moves).toHaveLength(3)
  })
})

test('deletes an empty section without a destination, and renumbers the positions', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const created = await createProject(transaction, ownerId, { name: 'Confetti', prefix: 'CF' })
    const added = await addSection(transaction as never, ownerId, created.id, { name: 'Empty' })

    const result = await deleteSection(transaction as never, ownerId, created.id, added!.key, {})

    expect(result).toMatchObject({ movedCards: 0 })
    expect(await keys(transaction, created.id, ownerId)).toEqual(['0:ready', '1:refined', '2:inbox'])
    expect((await eventsOf(transaction, created.id, 'section.deleted')).map(item => item.payload)).toEqual([
      { key: added!.key, name: 'Empty', movedCards: 0 }
    ])
    expect(await eventsOf(transaction, created.id, 'card.moved')).toHaveLength(0)
  })
})

test('a deleted section is ignored: not listed, not a card, section or position target, not renamable', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId, extra } = await seedDeleteProject(transaction, ownerId)
    await deleteSection(transaction as never, ownerId, projectId, extra, { destinationKey: 'inbox' })

    expect((await listSections(transaction, projectId, ownerId))!.map(item => item.key)).toEqual(['ready', 'refined', 'inbox'])
    await expect(sectionPositions(transaction, projectId, extra)).rejects.toBeInstanceOf(SectionNotFoundError)
    await expect(createCard(transaction as never, ownerId, projectId, { title: 'New', description: null, backlogSection: extra })).rejects.toBeInstanceOf(SectionNotFoundError)
    await expect(moveCard(transaction as never, ownerId, 'CF-1', { backlogSection: extra, beforeCardKey: null })).rejects.toBeInstanceOf(SectionNotFoundError)
    await expect(moveBacklogCards(transaction as never, ownerId, projectId, { fromSection: 'ready', toSection: extra, cardKeys: ['CF-1'] })).rejects.toBeInstanceOf(SectionNotFoundError)
    await expect(moveSection(transaction as never, ownerId, projectId, extra, { beforeKey: null })).resolves.toBeUndefined()
    await expect(moveSection(transaction as never, ownerId, projectId, 'inbox', { beforeKey: extra })).rejects.toBeInstanceOf(SectionPositionTargetNotFoundError)
    await expect(renameSection(transaction as never, ownerId, projectId, extra, { name: 'Back' })).resolves.toBeUndefined()
    await expect(deleteSection(transaction as never, ownerId, projectId, extra, { destinationKey: 'inbox' })).resolves.toBeUndefined()
    // New sections are placed among the live ones only.
    const added = await addSection(transaction as never, ownerId, projectId, { name: 'Next' })
    expect(added!.position).toBe(2)
  })
})

test('refuses Inbox and the section that feeds the board, a missing, unknown, deleted or own destination, and others\' projects', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const otherId = await createOwner(transaction)
    const { projectId, extra } = await seedDeleteProject(transaction, ownerId)
    const gone = await addSection(transaction as never, ownerId, projectId, { name: 'Gone' })
    await deleteSection(transaction as never, ownerId, projectId, gone!.key, {})
    const remove = (key: string, destinationKey?: string, actor = ownerId) => deleteSection(transaction as never, actor, projectId, key, { destinationKey })
    const before = await cardOrder(transaction, projectId)

    await expect(remove('inbox', 'refined')).rejects.toBeInstanceOf(SectionProtectedError)
    await expect(remove('ready', 'refined')).rejects.toThrow('The section that feeds the board can\'t be deleted')
    await expect(remove(extra)).rejects.toBeInstanceOf(SectionDestinationError)
    await expect(remove(extra, 'nope')).rejects.toBeInstanceOf(SectionDestinationError)
    await expect(remove(extra, gone!.key)).rejects.toBeInstanceOf(SectionDestinationError)
    await expect(remove(extra, extra)).rejects.toBeInstanceOf(SectionDestinationError)
    await expect(remove(extra, 'refined', otherId)).resolves.toBeUndefined()
    await expect(remove('nope', 'refined')).resolves.toBeUndefined()

    expect(await cardOrder(transaction, projectId)).toEqual(before)
    expect((await listSections(transaction, projectId, ownerId))!.map(item => item.key)).toEqual(['ready', 'refined', 'inbox', extra])
    expect(await eventsOf(transaction, projectId, 'section.deleted')).toHaveLength(1)
  })
})

test('writes nothing when an event cannot be written', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId, extra } = await seedDeleteProject(transaction, ownerId)
    const before = await cardOrder(transaction, projectId)

    await expect(deleteSection(failingEventInsert(transaction), ownerId, projectId, extra, { destinationKey: 'inbox' })).rejects.toThrow('event insert failed')
    expect(await cardOrder(transaction, projectId)).toEqual(before)
    expect((await listSections(transaction, projectId, ownerId))!.map(item => item.key)).toContain(extra)
  })
})

const boardKeyOf = async (transaction: DatabaseTransaction, projectId: string) =>
  (await transaction.select({ key: project.boardSectionKey }).from(project).where(eq(project.id, projectId)))[0]!.key

test('new projects feed the board from Ready', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const created = await createProject(transaction, await createOwner(transaction), { name: 'Confetti', prefix: 'CF' })
    expect(created.boardSectionKey).toBe('ready')
  })
})

test('choosing a section sets it, puts it on top, keeps the others in order and keeps card ranks in section order', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId, extra } = await seedMoveProject(transaction, ownerId)

    const result = await setBoardSection(transaction as never, ownerId, projectId, { sectionKey: extra })
    expect(result).toMatchObject({ boardSectionKey: extra })
    expect(result!.items.map(item => item.key)).toEqual([extra, 'ready', 'refined', 'inbox'])
    expect(await boardKeyOf(transaction, projectId)).toBe(extra)
    expect(await keys(transaction, projectId, ownerId)).toEqual([`0:${extra}`, '1:ready', '2:refined', '3:inbox'])
    expect(await cardOrder(transaction, projectId)).toEqual([
      `6@${extra}:1`, '1@ready:2', '2@ready:3', '3@refined:4', '4@inbox:5', '5@inbox:6'
    ])

    expect((await eventsOf(transaction, projectId, 'section.moved')).map(item => item.payload))
      .toEqual([{ key: extra, name: 'Sprint', previousPosition: 3, position: 0 }])
    const changed = await eventsOf(transaction, projectId, 'project.board_section_changed')
    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      actorId: ownerId, aggregateType: 'project', aggregateId: projectId, version: 1,
      payload: { previousKey: 'ready', previousName: 'Ready', key: extra, name: 'Sprint' }
    })
  })
})

test('choosing the section that already feeds the board changes nothing and writes no event', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId } = await seedMoveProject(transaction, ownerId)
    const before = await cardOrder(transaction, projectId)

    await expect(setBoardSection(transaction as never, ownerId, projectId, { sectionKey: 'ready' })).resolves.toMatchObject({ boardSectionKey: 'ready' })
    expect(await cardOrder(transaction, projectId)).toEqual(before)
    expect(await eventsOf(transaction, projectId, 'project.board_section_changed')).toHaveLength(0)
    expect(await eventsOf(transaction, projectId, 'section.moved')).toHaveLength(0)
  })
})

test('does not change the board of someone else\'s project, and refuses an unknown or deleted section', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const otherId = await createOwner(transaction)
    const { projectId, extra } = await seedMoveProject(transaction, ownerId)
    await deleteSection(transaction as never, ownerId, projectId, extra, { destinationKey: 'inbox' })

    await expect(setBoardSection(transaction as never, otherId, projectId, { sectionKey: 'refined' })).resolves.toBeUndefined()
    await expect(setBoardSection(transaction as never, ownerId, projectId, { sectionKey: 'nope' })).rejects.toBeInstanceOf(SectionNotFoundError)
    await expect(setBoardSection(transaction as never, ownerId, projectId, { sectionKey: extra })).rejects.toBeInstanceOf(SectionNotFoundError)
    expect(await boardKeyOf(transaction, projectId)).toBe('ready')
    expect(await eventsOf(transaction, projectId, 'project.board_section_changed')).toHaveLength(0)
  })
})

test('writes nothing when the event cannot be written', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId, extra } = await seedMoveProject(transaction, ownerId)
    const before = await cardOrder(transaction, projectId)

    await expect(setBoardSection(failingEventInsert(transaction), ownerId, projectId, { sectionKey: extra })).rejects.toThrow('event insert failed')
    expect(await boardKeyOf(transaction, projectId)).toBe('ready')
    expect(await keys(transaction, projectId, ownerId)).toEqual(['0:ready', '1:refined', '2:inbox', expect.stringMatching(/^3:/)])
    expect(await cardOrder(transaction, projectId)).toEqual(before)
  })
})

test('the pin rule and the delete protection follow the chosen section', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { projectId, extra } = await seedMoveProject(transaction, ownerId)
    await setBoardSection(transaction as never, ownerId, projectId, { sectionKey: 'refined' })
    // Now: refined, ready, inbox, extra.
    const move = (key: string, beforeKey: string | null) => moveSection(transaction as never, ownerId, projectId, key, { beforeKey })

    await expect(move('refined', null)).rejects.toBeInstanceOf(SectionPinnedError)
    await expect(move(extra, 'refined')).rejects.toBeInstanceOf(SectionPinnedError)
    // Ready is an ordinary section again.
    await move('ready', null)
    expect(await keys(transaction, projectId, ownerId)).toEqual(['0:refined', '1:inbox', `2:${extra}`, '3:ready'])
    await expect(deleteSection(transaction as never, ownerId, projectId, 'refined', { destinationKey: 'inbox' })).rejects.toThrow('The section that feeds the board can\'t be deleted')
    await expect(deleteSection(transaction as never, ownerId, projectId, 'ready', { destinationKey: 'inbox' })).resolves.toMatchObject({ movedCards: 2 })
  })
})

test('migration default: a project row without the column set feeds the board from Ready', async () => {
  await inRolledBackTransaction(async (transaction) => {
    const ownerId = await createOwner(transaction)
    const { rows: [row] } = await transaction.execute(sql`insert into project (owner_id, name, prefix) values (${ownerId}, 'Old', 'OLD') returning board_section_key`)
    expect(row).toMatchObject({ board_section_key: 'ready' })
  })
})
