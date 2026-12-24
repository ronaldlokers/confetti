/// <reference types="node" />
import { env } from 'node:process'

import { setupE2e } from '~~/test/e2e'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { label } from '#server/database/schema/label'
import { project } from '#server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
let projectId: string | undefined
let registeredEmail: string | undefined

afterEach(async () => {
  const createdProjectId = projectId
  const email = registeredEmail
  projectId = undefined
  registeredEmail = undefined

  if (createdProjectId) {
    await database.transaction(async (transaction) => {
      await transaction.execute(sql`set local session_replication_role = replica`)
      await transaction.delete(domainEvent).where(eq(domainEvent.projectId, createdProjectId))
    })
    await database.delete(card).where(eq(card.projectId, createdProjectId))
    await database.delete(project).where(eq(project.id, createdProjectId))
  }

  if (email) {
    await database.delete(user).where(eq(user.email, email))
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('create card API', async () => {
  await setupE2e()

  test('creates a card for an authenticated project owner', async () => {
    const page = await openPage('/login')
    const anonymousStatus = await page.evaluate(async () => {
      return (await fetch('/api/v1/projects/1a8c4cb2-bcaa-45e9-930b-81a46cc86319/cards', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Anonymous card' })
      })).status
    })

    expect(anonymousStatus).toBe(401)

    const account = await createTestAccount({ name: 'Project Owner' })
    registeredEmail = account.email
    const [owner] = await database
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, account.email))

    if (!owner) {
      throw new Error('Project owner was not found')
    }

    const [createdProject] = await database
      .insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning({ id: project.id })
    await syncProjectOwners(database)

    if (!createdProject) {
      throw new Error('Project was not returned after creation')
    }

    await createDefaultSections(database, createdProject.id)

    projectId = createdProject.id
    await loginTestAccount(page, account)

    const response = await page.evaluate(async (projectId) => {
      const response = await fetch(`/api/v1/projects/${projectId}/cards`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: ' Create the card API ' })
      })

      return { status: response.status, body: await response.json() }
    }, projectId)

    expect(response).toMatchObject({
      status: 201,
      body: {
        id: expect.any(String),
        key: `${prefix}-1`,
        title: 'Create the card API',
        description: null,
        backlogSection: 'inbox',
        status: 'todo',
        rank: 1,
        createdAt: expect.any(String),
        updatedAt: expect.any(String)
      }
    })

    const [storedEvent] = await database
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.aggregateId, response.body.id as string))

    expect(storedEvent).toMatchObject({
      type: 'card.created',
      actorId: owner.id,
      projectId,
      payload: { key: `${prefix}-1`, title: 'Create the card API' }
    })

    const [bug] = await database.insert(label).values({ projectId, name: 'bug', color: 'slate' }).returning()
    const create = (body: object) => page.evaluate(async ({ projectId, body }) => {
      const response = await fetch(`/api/v1/projects/${projectId}/cards`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })

      return { status: response.status, body: await response.json() }
    }, { projectId, body })

    expect(await create({ title: 'Complete card', status: 'in progress', labelIds: [bug!.id] })).toMatchObject({
      status: 201,
      body: { key: `${prefix}-2`, status: 'in_progress', statusName: 'In Progress', labels: [{ id: bug!.id, name: 'bug' }] }
    })
    expect((await create({ title: 'Refused', status: 'Nope' })).status).toBe(422)
    expect((await create({ title: 'Refused', labelIds: [projectId] })).status).toBe(422)
    expect(await database.select().from(card).where(eq(card.projectId, projectId))).toHaveLength(2)
  })
})
