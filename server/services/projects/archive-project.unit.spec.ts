import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { section } from '#server/database/schema/section'
import { createCard } from '#server/services/cards/create-card'
import { setCardArchived } from '#server/services/cards/archive-card'
import { updateCard } from '#server/services/cards/update-card'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { ArchivedProjectError, setProjectArchived, SprintRunningError } from './archive-project'
import { createLabel } from './labels'
import { addSection, createDefaultSections } from './sections'
import { listProjects } from './list-projects'
import { renameProject } from './update-project'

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
  const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF' }).returning()
  await syncProjectOwners(transaction)
  await createDefaultSections(transaction, created!.id)
  return { ownerId, otherId, projectId: created!.id }
}

const events = (transaction: DatabaseTransaction, projectId: string) =>
  transaction.select({ type: domainEvent.type }).from(domainEvent).where(eq(domainEvent.projectId, projectId))

test('archives and restores a project, one event each, and repeating does nothing', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)

    const eventTypes = async () => (await events(transaction, projectId)).map(({ type }) => type).sort()

    await expect(setProjectArchived(transaction as never, ownerId, projectId, true)).resolves.toBe(true)
    expect(await eventTypes()).toEqual(['project.archived'])
    await expect(setProjectArchived(transaction as never, ownerId, projectId, true)).resolves.toBe(true)
    const [archived] = await transaction.select().from(project).where(eq(project.id, projectId))
    expect(archived!.archivedAt).toBeInstanceOf(Date)
    expect(await eventTypes()).toEqual(['project.archived'])

    await expect(setProjectArchived(transaction as never, ownerId, projectId, false)).resolves.toBe(true)
    expect(await eventTypes()).toEqual(['project.archived', 'project.restored'])
    await expect(setProjectArchived(transaction as never, ownerId, projectId, false)).resolves.toBe(true)
    const [restored] = await transaction.select().from(project).where(eq(project.id, projectId))
    expect(restored!.archivedAt).toBeNull()

    expect(await eventTypes()).toEqual(['project.archived', 'project.restored'])
  })
})

test('leaves a project that is not the owner\'s alone', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { otherId, projectId } = await seed(transaction)

    await expect(setProjectArchived(transaction as never, otherId, projectId, true)).resolves.toBe(false)
    const [stored] = await transaction.select().from(project).where(eq(project.id, projectId))
    expect(stored!.archivedAt).toBeNull()
    expect(await events(transaction, projectId)).toEqual([])
  })
})

test('refuses to archive while a sprint runs, naming it, but not for a planned sprint', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const [inbox] = await transaction.select({ position: section.position }).from(section).where(eq(section.projectId, projectId)).limit(1)
    const [planned] = await transaction.insert(section).values({
      projectId, key: randomUUID(), name: 'Sprint 12', position: inbox!.position + 100, type: 'sprint', sprintState: 'planned'
    }).returning()

    await expect(setProjectArchived(transaction as never, ownerId, projectId, true)).resolves.toBe(true)
    await setProjectArchived(transaction as never, ownerId, projectId, false)

    await transaction.update(section).set({ sprintState: 'active' }).where(eq(section.id, planned!.id))
    await expect(setProjectArchived(transaction as never, ownerId, projectId, true)).rejects.toThrow(new SprintRunningError('Sprint 12'))
    await expect(setProjectArchived(transaction as never, ownerId, projectId, true)).rejects.toThrow('Complete Sprint 12 before you archive this project.')
    const [stored] = await transaction.select().from(project).where(eq(project.id, projectId))
    expect(stored!.archivedAt).toBeNull()
  })
})

test('lists archived projects apart from active ones', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    await setProjectArchived(transaction as never, ownerId, projectId, true)

    expect((await listProjects(transaction as never, ownerId)).map(({ id }) => id)).toEqual([])
    expect((await listProjects(transaction as never, ownerId, undefined, true)).map(({ id }) => id)).toEqual([projectId])
  })
})

test('rejects every change in an archived project, and allows them again after a restore', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const created = await createCard(transaction as never, ownerId, projectId, { title: 'Party', description: null, backlogSection: 'inbox' })
    const key = `CF-${created.number}`
    await setProjectArchived(transaction as never, ownerId, projectId, true)

    const changes = [
      () => createCard(transaction as never, ownerId, projectId, { title: 'Late', description: null, backlogSection: 'inbox' }),
      () => updateCard(transaction as never, ownerId, key, { title: 'Renamed' }),
      () => setCardArchived(transaction as never, ownerId, key, true),
      () => createLabel(transaction as never, ownerId, projectId, { name: 'Bug' }),
      () => addSection(transaction as never, ownerId, projectId, { name: 'Later' }),
      () => renameProject(transaction as never, ownerId, projectId, { name: 'Sprinkles' })
    ]
    for (const change of changes) {
      await transaction.execute('savepoint change' as never)
      await expect(change()).rejects.toBeInstanceOf(ArchivedProjectError)
      await transaction.execute('rollback to savepoint change' as never)
    }

    await setProjectArchived(transaction as never, ownerId, projectId, false)
    await expect(updateCard(transaction as never, ownerId, key, { title: 'Renamed' })).resolves.toMatchObject({ title: 'Renamed' })
  })
})
