import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { section } from '#server/database/schema/section'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { and, eq } from 'drizzle-orm'
import { createProject } from './create-project'
import { addSection, listSections, renameSection } from './sections'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required to run database tests')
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
        { key: extra, name: 'Sprint 1', position: -1 },
        { key: 'ready', name: 'Ready', position: 0 },
        { key: 'refined', name: 'Refined', position: 1 },
        { key: 'inbox', name: 'Inbox', position: 2 }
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
      { key: 'ready', name: 'Ready', position: 0 },
      { key: 'refined', name: 'Refined', position: 1 },
      { key: 'inbox', name: 'Inbox', position: 2 }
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

    expect(renamed).toEqual({ key: 'inbox', name: 'Triage', position: 2 })
    expect(await listSections(transaction, created.id, ownerId)).toEqual([
      { key: 'ready', name: 'Ready', position: 0 },
      { key: 'refined', name: 'Refined', position: 1 },
      { key: 'inbox', name: 'Triage', position: 2 }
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
