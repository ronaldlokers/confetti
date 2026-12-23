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
const projectIds: string[] = []
const emails: string[] = []

interface Timeline { events: { id: string, type: string, card: unknown, aggregate: unknown, actor: unknown }[], hasMore: boolean, nextCursor: string | null }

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

// Random prefix per file: fixed ids would collide with other files running in parallel.
const idPrefix = randomUUID().slice(0, 8)
const eventId = (n: number) => `${idPrefix}-0000-4000-8000-${String(n).padStart(12, '0')}`

function cardEvent(ownerId: string, projectId: string, n: number, occurredAt: Date, aggregateId = eventId(900 + n)) {
  return {
    id: eventId(n), actorId: ownerId, projectId, aggregateType: 'card', aggregateId, version: 1, occurredAt,
    type: 'card.updated', payload: { key: `${prefix}-1`, changes: { title: `Change ${n}` } }
  }
}

async function requestTimeline(page: Page, projectId: string, query = '') {
  return page.evaluate(async ([projectId, query]) => {
    const response = await fetch(`/api/v1/projects/${projectId}/timeline${query}`)
    return { status: response.status, body: await response.json() as unknown }
  }, [projectId, query] as const)
}

async function fetchTimeline(page: Page, projectId: string, query = '') {
  const response = await requestTimeline(page, projectId, query)
  expect(response.status).toBe(200)
  return response.body as Timeline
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

describe('project timeline API', async () => {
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
    expect(await requestTimeline(page, '1a8c4cb2-bcaa-45e9-930b-81a46cc86319')).toMatchObject({ status: 401 })
  })

  test('does not distinguish another owner’s project from a missing or invalid one', async () => {
    const { id } = await createProject(owner.id)
    await database.insert(domainEvent).values(cardEvent(owner.id, id, 1, new Date()))

    for (const projectId of [id, '1a8c4cb2-bcaa-45e9-930b-81a46cc86319', 'not-a-uuid']) {
      const response = await requestTimeline(otherPage, projectId)
      expect(response).toMatchObject({ status: 404, body: { error: { code: 'not_found', message: 'Project not found' } } })
      expect(JSON.stringify(response.body)).not.toContain('Change 1')
    }
  })

  test('returns newest first with a descending ID tie-break, scoped to the project', async () => {
    const { id } = await createProject(owner.id)
    const { id: otherId } = await createProject(owner.id, otherPrefix)
    const earlier = new Date('2026-01-01T10:00:00Z')
    const later = new Date('2026-01-01T11:00:00Z')
    await database.insert(domainEvent).values([
      cardEvent(owner.id, id, 3, earlier),
      cardEvent(owner.id, id, 2, later),
      cardEvent(owner.id, id, 5, later),
      cardEvent(owner.id, id, 1, later),
      cardEvent(owner.id, otherId, 4, later)
    ])

    const timeline = await fetchTimeline(ownerPage, id)
    expect(timeline.events.map(entry => entry.id)).toEqual([eventId(5), eventId(2), eventId(1), eventId(3)])
    expect(timeline).toMatchObject({ hasMore: false, nextCursor: null })
  })

  test('includes version, actor, aggregate and current card data, with null for a deleted card', async () => {
    const { id } = await createProject(owner.id)
    const [live] = await database.insert(card).values({ projectId: id, number: 1, rank: 1, title: 'Current title', type: 'epic' }).returning()
    const occurredAt = new Date('2026-01-01T10:00:00Z')
    await database.insert(domainEvent).values([
      cardEvent(owner.id, id, 1, occurredAt, live?.id),
      cardEvent(owner.id, id, 2, new Date('2026-01-01T09:00:00Z'))
    ])

    const { events } = await fetchTimeline(ownerPage, id)
    expect(events[0]).toEqual({
      id: eventId(1), type: 'card.updated', version: 1, occurredAt: occurredAt.toISOString(),
      actor: { id: owner.id, name: owner.name, agent: false },
      aggregate: { type: 'card', id: live?.id },
      card: { key: `${prefix}-1`, title: 'Current title', type: 'epic' },
      payload: { key: `${prefix}-1`, changes: { title: 'Change 1' } }
    })
    expect(events[1]).toMatchObject({ id: eventId(2), aggregate: { type: 'card', id: eventId(902) }, card: null })
  })

  test('returns the stored project.created event as the oldest entry without duplicating it', async () => {
    const { id } = await createProject(owner.id)
    await database.insert(domainEvent).values([
      {
        id: eventId(1), actorId: owner.id, projectId: id, aggregateType: 'project', aggregateId: id, version: 1,
        type: 'project.created', occurredAt: new Date('2026-01-01T09:00:00Z'), payload: { name: prefix, prefix }
      },
      cardEvent(owner.id, id, 2, new Date('2026-01-01T10:00:00Z'))
    ])

    const { events } = await fetchTimeline(ownerPage, id)
    expect(events.map(entry => entry.id)).toEqual([eventId(2), eventId(1)])
    expect(events[1]).toMatchObject({
      type: 'project.created', aggregate: { type: 'project', id }, card: null,
      actor: { id: owner.id, name: owner.name, agent: false }, payload: { name: prefix, prefix }
    })
  })

  test('pages with a stable cursor: no duplicates or gaps while new events arrive, and the last page reports no more', async () => {
    const { id } = await createProject(owner.id)
    const same = new Date('2026-01-01T10:00:00Z')
    await database.insert(domainEvent).values([
      cardEvent(owner.id, id, 1, new Date('2026-01-01T09:00:00Z')),
      cardEvent(owner.id, id, 2, same),
      cardEvent(owner.id, id, 3, same),
      cardEvent(owner.id, id, 4, same),
      cardEvent(owner.id, id, 5, new Date('2026-01-01T11:00:00Z'))
    ])

    const first = await fetchTimeline(ownerPage, id, '?limit=2')
    expect(first.events.map(entry => entry.id)).toEqual([eventId(5), eventId(4)])
    expect(first.hasMore).toBe(true)

    // A newer event and an event tied with the cursor timestamp but a higher ID arrive between page fetches.
    await database.insert(domainEvent).values([
      cardEvent(owner.id, id, 6, new Date('2026-01-01T12:00:00Z')),
      cardEvent(owner.id, id, 7, same)
    ])

    const second = await fetchTimeline(ownerPage, id, `?limit=2&before=${first.nextCursor}`)
    expect(second.events.map(entry => entry.id)).toEqual([eventId(3), eventId(2)])
    expect(second.hasMore).toBe(true)

    const third = await fetchTimeline(ownerPage, id, `?limit=2&before=${second.nextCursor}`)
    expect(third.events.map(entry => entry.id)).toEqual([eventId(1)])
    expect(third).toMatchObject({ hasMore: false, nextCursor: null })
  })

  test('keeps the cursor exact for events that differ only below the millisecond', async () => {
    const { id } = await createProject(owner.id)
    for (const n of [1, 2, 3]) {
      await database.execute(sql`
        insert into domain_event (id, actor_id, project_id, aggregate_type, aggregate_id, version, type, payload, occurred_at)
        values (${eventId(n)}::uuid, ${owner.id}, ${id}::uuid, 'card', ${eventId(900 + n)}, 1, 'card.updated',
          ${JSON.stringify({ key: `${prefix}-1`, changes: { title: 'x' } })}::jsonb, ${`2026-01-01 10:00:00.000${n}00+00`}::timestamptz)
      `)
    }

    const first = await fetchTimeline(ownerPage, id, '?limit=1')
    const second = await fetchTimeline(ownerPage, id, `?limit=1&before=${first.nextCursor}`)
    const third = await fetchTimeline(ownerPage, id, `?limit=1&before=${second.nextCursor}`)
    expect([first, second, third].map(page => page.events[0]?.id)).toEqual([eventId(3), eventId(2), eventId(1)])
  })

  test.each(['limit=0', 'limit=101', 'limit=abc', 'limit=1.5', 'before=garbage', `before=${Buffer.from('["x","y"]').toString('base64url')}`])(
    'rejects the invalid query %s',
    async (query) => {
      const { id } = await createProject(owner.id)
      expect(await requestTimeline(ownerPage, id, `?${query}`)).toMatchObject({ status: 400, body: { error: { code: 'validation', message: 'Invalid timeline query' } } })
    }
  )

  test('accepts the maximum limit', async () => {
    const { id } = await createProject(owner.id)
    expect(await requestTimeline(ownerPage, id, '?limit=100')).toMatchObject({ status: 200 })
  })
})
