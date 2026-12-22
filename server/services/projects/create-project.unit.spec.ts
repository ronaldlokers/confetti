import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { and, eq, sql } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { section } from '#server/database/schema/section'
import { createProject, ProjectPrefixConflictError } from './create-project'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

async function inRollbackTransaction(
  assertions: (transaction: DatabaseTransaction) => Promise<void>
) {
  try {
    await database.transaction(async (transaction) => {
      await assertions(transaction)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) {
      return
    }

    throw error
  }

  throw new Error('Test transaction was not rolled back')
}

async function createActor(transaction: DatabaseTransaction) {
  const actorId = randomUUID()

  await transaction.insert(user).values({
    id: actorId,
    name: 'Project Owner',
    email: `project-${actorId}@example.com`
  })

  return actorId
}

test('creates a project and its event in one transaction', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const created = await createProject(transaction, actorId, {
      name: ' Confetti ',
      prefix: ' cf '
    })
    const [event] = await transaction
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.projectId, created.id))

    expect(created).toMatchObject({ ownerId: actorId, name: 'Confetti', prefix: 'CF' })
    expect(event).toMatchObject({
      type: 'project.created',
      version: 1,
      actorId,
      projectId: created.id,
      aggregateType: 'project',
      aggregateId: created.id,
      payload: { name: 'Confetti', prefix: 'CF' }
    })
  })
})

test('makes the creator the only Owner of a new project', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const created = await createProject(transaction, actorId, { name: 'Confetti', prefix: 'CF' })
    const members = await transaction.select({ userId: projectMember.userId, role: projectMember.role })
      .from(projectMember).where(eq(projectMember.projectId, created.id))

    expect(members).toEqual([{ userId: actorId, role: 'owner' }])
  })
})

test('gives a new project the Ready, Refined and Inbox sections in display order', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    const created = await createProject(transaction, actorId, { name: 'Confetti', prefix: 'CF' })
    const sections = await transaction
      .select({ key: section.key, name: section.name, position: section.position })
      .from(section)
      .where(eq(section.projectId, created.id))
      .orderBy(section.position)

    expect(sections).toEqual([
      { key: 'ready', name: 'Ready', position: 0 },
      { key: 'refined', name: 'Refined', position: 1 },
      { key: 'inbox', name: 'Inbox', position: 2 }
    ])
  })
})

test('rolls back the project when its event cannot be stored', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)
    await transaction.execute(sql`
      alter table ${domainEvent}
      add constraint domain_event_reject_rolled_back_project
      check (${domainEvent.payload}->>'name' <> 'Rolled back')
    `)

    await expect(
      createProject(transaction, actorId, { name: 'Rolled back', prefix: 'RB' })
    ).rejects.toThrow()

    const createdProjects = await transaction
      .select()
      .from(project)
      .where(eq(project.prefix, 'RB'))

    expect(createdProjects).toEqual([])
  })
})

test('rejects a duplicate prefix for the same owner', async () => {
  await inRollbackTransaction(async (transaction) => {
    const actorId = await createActor(transaction)

    await createProject(transaction, actorId, { name: 'Confetti', prefix: 'CF' })

    await expect(
      createProject(transaction, actorId, { name: 'Another project', prefix: 'CF' })
    ).rejects.toBeInstanceOf(ProjectPrefixConflictError)

    const projects = await transaction
      .select()
      .from(project)
      .where(and(eq(project.ownerId, actorId), eq(project.prefix, 'CF')))

    expect(projects).toHaveLength(1)
  })
})

test('rejects a prefix another owner already uses', async () => {
  await inRollbackTransaction(async (transaction) => {
    const firstOwner = await createActor(transaction)
    const secondOwner = await createActor(transaction)

    await createProject(transaction, firstOwner, { name: 'Confetti', prefix: 'CF' })

    const attempt = createProject(transaction, secondOwner, { name: 'Other', prefix: 'CF' })
    await expect(attempt).rejects.toBeInstanceOf(ProjectPrefixConflictError)
    // The error does not say whose project holds the prefix.
    await expect(attempt).rejects.toThrow(/^Project prefix is already in use$/)

    const secondOwnerProjects = await transaction.select().from(project).where(eq(project.ownerId, secondOwner))
    expect(secondOwnerProjects).toEqual([])
  })
})
