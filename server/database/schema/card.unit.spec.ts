import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, expect, test } from 'vitest'

import { createDatabase } from '..'
import type { CardBacklogSection, CardStatus } from '../../../shared/constants/card'
import { user } from './auth'
import { card } from './card'
import { project } from './project'
import { section } from './section'
import { createDefaultSections } from '#server/services/projects/sections'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
const ownerId = randomUUID()
const email = `card-${randomUUID()}@example.com`
let projectId: string

beforeEach(async () => {
  await database.insert(user).values({ id: ownerId, name: 'Card Owner', email })

  const [createdProject] = await database
    .insert(project)
    .values({ ownerId, name: 'Confetti', prefix: 'CF' })
    .returning({ id: project.id })

  if (!createdProject) {
    throw new Error('Project was not returned after creation')
  }

  projectId = createdProject.id
  await createDefaultSections(database, projectId)
})

afterEach(async () => {
  await database.delete(card).where(eq(card.projectId, projectId))
  await database.delete(project).where(eq(project.id, projectId))
  await database.delete(user).where(eq(user.id, ownerId))
})

afterAll(async () => {
  await database.$client.end()
})

test('stores minimal card content with default workflow state', async () => {
  const [created] = await database
    .insert(card)
    .values({ projectId, number: 1, rank: 1, title: 'Create a card', description: '**Useful context**' })
    .returning()

  expect(created).toMatchObject({
    projectId,
    number: 1,
    rank: 1,
    title: 'Create a card',
    description: '**Useful context**',
    backlogSection: 'inbox',
    status: 'todo'
  })
  expect(created?.id).toBeTypeOf('string')
  expect(created?.createdAt).toBeInstanceOf(Date)
  expect(created?.updatedAt).toBeInstanceOf(Date)
})

test('stores another valid workflow state', async () => {
  const [created] = await database
    .insert(card)
    .values({
      projectId,
      number: 1,
      rank: 1,
      title: 'Finish a card',
      backlogSection: 'ready',
      status: 'done'
    })
    .returning()

  expect(created).toMatchObject({ backlogSection: 'ready', status: 'done' })
})

test.each([
  { title: ' ', backlogSection: 'inbox', status: 'todo' },
  { title: 'Invalid backlog section', backlogSection: 'invalid', status: 'todo' },
  { title: 'Invalid status', backlogSection: 'inbox', status: 'invalid' }
])('rejects invalid card values', async ({ title, backlogSection, status }) => {
  await expect(
    database.insert(card).values({
      projectId,
      number: 1,
      rank: 1,
      title,
      backlogSection: backlogSection as CardBacklogSection,
      status: status as CardStatus
    })
  ).rejects.toThrow()
})

test('rejects a card in a section that only exists in another project', async () => {
  const [other] = await database.insert(project).values({ ownerId, name: 'Other', prefix: 'OT' }).returning()
  const key = randomUUID()
  await database.insert(section).values({ projectId: other!.id, key, name: 'Sprint', position: 0 })

  try {
    await expect(
      database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Wrong project', backlogSection: key as CardBacklogSection })
    ).rejects.toThrow()
    await expect(
      database.insert(card).values({ projectId: other!.id, number: 1, rank: 1, title: 'Right project', backlogSection: key as CardBacklogSection })
    ).resolves.toBeDefined()
  } finally {
    await database.delete(card).where(eq(card.projectId, other!.id))
    await database.delete(project).where(eq(project.id, other!.id))
  }
})

test('keeps a project referenced by a card', async () => {
  await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Keep my project' })

  await expect(database.delete(project).where(eq(project.id, projectId))).rejects.toThrow()
})

test.each([
  { number: 0, rank: 1 },
  { number: 1, rank: 0 }
])('rejects non-positive card positions', async ({ number, rank }) => {
  await expect(
    database.insert(card).values({ projectId, number, rank, title: 'Invalid position' })
  ).rejects.toThrow()
})

test('keeps card numbers and ranks unique within a project', async () => {
  await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Existing card' })

  await expect(
    database.insert(card).values({ projectId, number: 1, rank: 2, title: 'Duplicate number' })
  ).rejects.toThrow()
  await expect(
    database.insert(card).values({ projectId, number: 2, rank: 1, title: 'Duplicate rank' })
  ).rejects.toThrow()
})
