/// <reference types="node" />
import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { createPage, waitForHydration } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { eq, inArray, sql } from 'drizzle-orm'
import type { Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { createDefaultSections } from '#server/services/projects/sections'

const databaseUrl = env.NUXT_DATABASE_URL
if (!databaseUrl || new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
const projectIds: string[] = []
let email: string | undefined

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
    if (email) await database.delete(user).where(eq(user.email, email))
  } finally {
    await database.$client.end()
  }
})

// Seeds CF-style history for ACT-1 and returns the project id and actor id.
async function seedHistory(ownerId: string) {
  const [created] = await database.insert(project).values({ ownerId, prefix: 'ACT', name: 'Activity' }).returning()
  await createDefaultSections(database, created!.id)
  if (!created) throw new Error('Project not created')
  projectIds.push(created.id)
  const projectId = created.id
  const [issue] = await database.insert(card).values({
    projectId, number: 1, rank: 1, title: 'Show activity', backlogSection: 'refined', status: 'in_progress'
  }).returning()
  if (!issue) throw new Error('Card not created')

  const base = { actorId: ownerId, projectId, aggregateType: 'card' as const, version: 1 }
  let minute = 0
  const at = () => new Date(Date.UTC(2026, 0, 1, 10, minute++))
  const taskCreated = (number: number) => ({
    ...base, aggregateId: randomUUID(), type: 'card.created', occurredAt: at(),
    payload: {
      key: `ACT-${number}`, parentCardId: issue.id, title: `Task ${number}`, description: null,
      backlogSection: 'inbox', status: 'todo', rank: number
    }
  })
  const taskDone = (number: number) => ({
    ...base, aggregateId: randomUUID(), type: 'card.updated', occurredAt: at(),
    payload: { key: `ACT-${number}`, parentCardId: issue.id, title: `Task ${number}`, changes: { status: 'done' }, previous: { status: 'todo' } }
  })
  const own = (type: string, payload: Record<string, unknown>) => ({ ...base, aggregateId: issue.id, type, occurredAt: at(), payload })

  await database.insert(domainEvent).values([
    own('card.created', { key: 'ACT-1', title: 'Show activity', description: null, backlogSection: 'inbox', status: 'todo', rank: 1 }),
    taskCreated(2), taskCreated(3), taskCreated(4),
    own('card.moved', { key: 'ACT-1', previousBacklogSection: 'inbox', backlogSection: 'refined', previousRank: 1, rank: 1 }),
    own('card.updated', { key: 'ACT-1', changes: { status: 'in_progress' }, previous: { status: 'todo' } }),
    taskDone(3),
    own('card.updated', { key: 'ACT-1', changes: { description: 'SECRET-DESCRIPTION-BODY' } }),
    own('card.updated', { key: 'ACT-1', changes: { epicKey: 'ACT-9' }, previous: { epicKey: null } }),
    // Not part of the contract: must never surface, not even as raw text.
    own('card.exploded', { leak: 'SECRET-PAYLOAD' })
  ])
  return projectId
}

const expected = [
  'Ada Activity created this issue in Inbox',
  'Ada Activity added 3 tasks',
  'Ada Activity moved this issue to Refined',
  'Ada Activity moved this issue from To do to In progress',
  'Ada Activity completed task ACT-3 Task 3',
  'Ada Activity changed the description of this issue',
  'Ada Activity added this issue to epic ACT-9'
]

describe('card activity', async () => {
  await setupE2e()

  let ownerId: string
  let page: Page

  beforeAll(async () => {
    const account = await createTestAccount({ name: 'Ada Activity' })
    email = account.email
    page = await createPage('/login')
    await loginTestAccount(page, account)
    const [owner] = await database.select({ id: user.id }).from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Owner not found')
    ownerId = owner.id
  })

  const entries = (scope: Page | ReturnType<Page['getByRole']>) => scope.locator('[data-activity-entry]')
  const texts = (scope: Page | ReturnType<Page['getByRole']>) => async () =>
    (await entries(scope).locator('[data-activity-text]').allTextContents()).map(text => text.replace(/\s+/g, ' ').replace(/\s*[A-Z][a-z]{2} \d+$/, '').trim())

  test('shows the history in order as readable sentences, never raw payloads', { timeout: 60_000 }, async () => {
    await seedHistory(ownerId)
    await page.goto(new URL('/cards/ACT-1', page.url()).href)
    await waitForHydration(page, '/cards/ACT-1', 'hydration')

    await expect.poll(texts(page)).toEqual(expected)
    const section = page.locator('[data-card-activity]')
    const content = await section.innerText()
    for (const leak of ['SECRET', '{', '}', 'payload', 'epicKey', 'backlogSection', 'card.exploded']) {
      expect(content).not.toContain(leak)
    }
    const pills = section.locator('[data-activity-status-pill]')
    await expect.poll(async () => pills.allTextContents()).toEqual(['To do', 'In progress'])
    expect(await section.locator('time').first().getAttribute('datetime')).toBe('2026-01-01T10:00:00.000Z')
  })

  test('adds an entry without a reload after the status changes', { timeout: 60_000 }, async () => {
    await seedHistory(ownerId)
    await page.goto(new URL('/cards/ACT-1', page.url()).href)
    await waitForHydration(page, '/cards/ACT-1', 'hydration')
    await expect.poll(texts(page)).toEqual(expected)

    await page.evaluate(() => Object.assign(window, { keep: true }))
    await page.locator('[data-status-button]').click()
    await page.getByRole('menuitemcheckbox', { name: 'Done' }).click()

    await expect.poll(texts(page)).toEqual([...expected, 'Ada Activity completed this issue'])
    expect(await page.evaluate(() => (window as unknown as { keep?: boolean }).keep)).toBe(true)
  })

  test('shows the activity in the backlog side panel', { timeout: 60_000 }, async () => {
    const projectId = await seedHistory(ownerId)
    await page.goto(new URL(`/projects/${projectId}/backlog?card=ACT-1`, page.url()).href)
    await waitForHydration(page, `/projects/${projectId}/backlog?card=ACT-1`, 'hydration')

    await expect.poll(texts(page.getByRole('dialog'))).toEqual(expected)
  })
})
