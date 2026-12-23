/// <reference types="node" />
import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { setupE2e } from '~~/test/e2e'
import { eq, inArray, sql } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()
const otherPrefix = uniquePrefix()

const databaseUrl = env.CONFETTI_DATABASE_URL
if (!databaseUrl || new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
// Random prefix: fixed ids would collide with other files running in parallel.
const idPrefix = randomUUID().slice(0, 8)
const projectIds: string[] = []
const emails: string[] = []

async function createOwner() {
  const account = await createTestAccount({ name: 'Timeline Owner' })
  emails.push(account.email)
  const [owner] = await database.select().from(user).where(eq(user.email, account.email))
  if (!owner) throw new Error('Test owner not found')
  return { account, owner }
}

async function createProject(ownerId: string, projectPrefix = prefix) {
  const [result] = await database.insert(project).values({ ownerId, prefix: projectPrefix, name: projectPrefix }).returning()
  await syncProjectOwners(database)
  await createDefaultSections(database, result!.id)
  if (!result) throw new Error('Test project not created')
  projectIds.push(result.id)
  return result
}

async function createCard(projectId: string, number = 1) {
  const [result] = await database.insert(card).values({ projectId, number, rank: number, title: 'Current title' }).returning()
  if (!result) throw new Error('Test card not created')
  return result
}

async function requestTimeline(page: Page, key: string) {
  return page.evaluate(async (key) => {
    const response = await fetch(`/api/v1/cards/${encodeURIComponent(key)}/events`)
    return { status: response.status, body: await response.json() as unknown }
  }, key)
}

afterEach(async () => {
  if (projectIds.length) {
    await database.transaction(async (transaction) => {
      await transaction.execute(sql`set local session_replication_role = replica`)
      await transaction.delete(domainEvent).where(inArray(domainEvent.projectId, projectIds))
    })
    await database.delete(card).where(inArray(card.projectId, projectIds))
    await database.delete(project).where(inArray(project.id, projectIds))
    projectIds.length = 0
  }
})

afterAll(async () => {
  try {
    if (emails.length) await database.delete(user).where(inArray(user.email, emails))
  } finally {
    await database.$client.end()
  }
})

describe('card timeline API', async () => {
  await setupE2e()

  let owner: Awaited<ReturnType<typeof createOwner>>['owner']
  let ownerPage: Page
  let otherPage: Page

  beforeAll(async () => {
    const primary = await createOwner()
    const other = await createOwner()
    owner = primary.owner
    ownerPage = await openPage('/login')
    otherPage = await openPage('/login')
    await loginTestAccount(ownerPage, primary.account)
    await loginTestAccount(otherPage, other.account)
  })

  test('requires an authenticated caller', async () => {
    const page = await openPage('/login')
    expect(await requestTimeline(page, `${prefix}-1`)).toMatchObject({ status: 401 })
  })

  test('returns an empty timeline for an owned card with no recorded events', async () => {
    const { id } = await createProject(owner.id)
    await createCard(id)

    expect(await requestTimeline(ownerPage, `${prefix}-1`)).toEqual({ status: 200, body: [] })
  })

  test('does not distinguish another owner’s card from a missing or invalid key', async () => {
    const { id } = await createProject(owner.id)
    const { id: aggregateId } = await createCard(id)
    await database.insert(domainEvent).values({
      actorId: owner.id, projectId: id, aggregateType: 'card', aggregateId, version: 1,
      type: 'card.updated', payload: { key: `${prefix}-1`, changes: { title: 'Private history' } }
    })

    for (const key of [`${prefix}-1`, `${prefix}-999`, `${prefix}-2147483648`]) {
      const response = await requestTimeline(otherPage, key)
      expect(response).toMatchObject({ status: 404, body: { error: { code: 'not_found', message: 'Card not found' } } })
      expect(JSON.stringify(response.body)).not.toContain('Private history')
    }
  })

  test('isolates events by project, aggregate type, and immutable card ID', async () => {
    const { id: projectId } = await createProject(owner.id)
    const { id: otherProjectId } = await createProject(owner.id, otherPrefix)
    const { id: aggregateId } = await createCard(projectId)
    const { id: otherCardId } = await createCard(projectId, 2)
    const base = {
      actorId: owner.id, projectId, aggregateType: 'card', aggregateId, version: 1,
      type: 'card.updated', payload: { key: `${prefix}-1`, changes: { title: 'Not this card’s event' } }
    }
    await database.insert(domainEvent).values([
      { ...base, projectId: otherProjectId },
      { ...base, projectId: otherProjectId, aggregateId: otherCardId, payload: { ...base.payload, parentCardId: aggregateId, title: 'Foreign subtask' } },
      { ...base, aggregateType: 'project' },
      { ...base, aggregateId: otherCardId }
    ])

    expect(await requestTimeline(ownerPage, `${prefix}-1`)).toEqual({ status: 200, body: [] })
  })

  test('projects a subtask event into the parent timeline without looking up a live subtask', async () => {
    const { id: projectId } = await createProject(owner.id)
    const { id: parentCardId } = await createCard(projectId)
    const taskId = randomUUID()
    const base = { actorId: owner.id, projectId, aggregateType: 'card', aggregateId: taskId, version: 1 }
    const stored = {
      key: `${prefix}-2`, parentCardId, title: 'Renamed task',
      changes: { title: 'Renamed task', description: null, status: 'done' },
      previous: { title: 'Original task', description: 'Old description', status: 'todo' }
    }
    const [valid] = await database.insert(domainEvent).values([
      { ...base, type: 'card.updated', payload: { ...stored, privateField: 'not public' } },
      { ...base, type: 'card.updated', payload: { ...stored, title: null } },
      { ...base, type: 'card.updated', version: 2, payload: stored },
      { ...base, type: 'card.internal', payload: stored },
      { ...base, type: 'card.updated', payload: { ...stored, parentCardId: null } }
    ]).returning()

    expect(await requestTimeline(ownerPage, `${prefix}-1`)).toEqual({
      status: 200,
      body: [{
        id: valid?.id,
        type: 'card.subtask.changed',
        version: 1,
        occurredAt: valid?.occurredAt.toISOString(),
        actor: { id: owner.id, name: owner.name, agent: false },
        payload: {
          key: `${prefix}-1`, taskKey: `${prefix}-2`, taskId, action: 'updated', title: stored.title,
          changes: stored.changes, previous: stored.previous
        }
      }]
    })
  })

  test('includes previous values on updates while projecting only known payload fields', async () => {
    const { id: projectId } = await createProject(owner.id)
    const { id: aggregateId } = await createCard(projectId)
    const base = { actorId: owner.id, projectId, aggregateType: 'card', aggregateId, version: 1 }
    const payload = { key: `${prefix}-1`, changes: { status: 'done', epicKey: null }, previous: { status: 'todo', epicKey: `${prefix}-2` } }
    const [updated] = await database.insert(domainEvent).values({
      ...base,
      type: 'card.updated',
      payload: { ...payload, privateField: 'not public', changes: { ...payload.changes, backlogSection: 'ready' } }
    }).returning()

    expect(await requestTimeline(ownerPage, `${prefix}-1`)).toEqual({
      status: 200,
      body: [{
        id: updated?.id,
        type: 'card.updated',
        version: 1,
        occurredAt: updated?.occurredAt.toISOString(),
        actor: { id: owner.id, name: owner.name, agent: false },
        payload
      }]
    })
  })

  test('reads immutable history newest first, breaking timestamp ties by descending ID', async () => {
    const { id: projectId } = await createProject(owner.id)
    const { id: aggregateId } = await createCard(projectId)
    const base = { actorId: owner.id, projectId, aggregateType: 'card', aggregateId, version: 1 }
    const earlier = new Date('2026-01-01T10:00:00Z')
    const later = new Date('2026-01-01T11:00:00Z')
    const created = {
      id: `${idPrefix}-0000-4000-8000-000000000003`,
      type: 'card.created',
      occurredAt: earlier,
      payload: { key: `${prefix}-1`, title: 'Original title', description: null, backlogSection: 'inbox', status: 'todo', rank: 1 }
    }
    const moved = {
      id: `${idPrefix}-0000-4000-8000-000000000001`,
      type: 'card.moved',
      occurredAt: later,
      payload: { key: `${prefix}-1`, previousBacklogSection: 'inbox', backlogSection: 'ready', previousRank: 1, rank: 2 }
    }
    const updated = {
      id: `${idPrefix}-0000-4000-8000-000000000002`,
      type: 'card.updated',
      occurredAt: later,
      payload: { key: `${prefix}-1`, changes: { title: 'Current title' } }
    }
    await database.insert(domainEvent).values([moved, created, updated].map(event => ({ ...base, ...event })))

    expect(await requestTimeline(ownerPage, `${prefix}-1`)).toEqual({
      status: 200,
      body: [updated, moved, created].map(event => ({
        ...event,
        version: 1,
        occurredAt: event.occurredAt.toISOString(),
        actor: { id: owner.id, name: owner.name, agent: false }
      }))
    })
  })
})
