import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, expect, test } from 'vitest'

import { createDatabase } from '..'
import { LABEL_COLORS, LABEL_NAME_MAX_LENGTH, type LabelColor } from '../../../shared/constants/project'
import { user } from './auth'
import { card } from './card'
import { cardLabel, label } from './label'
import { project } from './project'
import { createDefaultSections } from '#server/services/projects/sections'
import { uniquePrefix } from '~~/test/helpers/prefix'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
const ownerId = randomUUID()
const email = `label-${randomUUID()}@example.com`
let projectIds: string[] = []

async function createProject() {
  const [created] = await database
    .insert(project)
    .values({ ownerId, name: 'Labels', prefix: uniquePrefix() })
    .returning({ id: project.id })
  projectIds.push(created!.id)
  await createDefaultSections(database, created!.id)
  return created!.id
}

async function createCard(projectId: string, number = 1) {
  const [created] = await database
    .insert(card)
    .values({ projectId, number, rank: number, title: `Card ${number}` })
    .returning({ id: card.id })
  return created!.id
}

async function createLabel(projectId: string, name = 'Bug') {
  const [created] = await database.insert(label).values({ projectId, name }).returning()
  return created!
}

beforeEach(async () => {
  await database.insert(user).values({ id: ownerId, name: 'Label Owner', email })
})

afterEach(async () => {
  for (const projectId of projectIds) {
    await database.delete(card).where(eq(card.projectId, projectId))
    await database.delete(project).where(eq(project.id, projectId))
  }
  projectIds = []
  await database.delete(user).where(eq(user.id, ownerId))
})

afterAll(async () => {
  await database.$client.end()
})

test('stores a label with the neutral colour by default', async () => {
  const projectId = await createProject()

  const created = await createLabel(projectId)

  expect(created).toMatchObject({ projectId, name: 'Bug', color: 'neutral', archivedAt: null })
})

test('accepts every palette colour', async () => {
  const projectId = await createProject()

  await expect(
    database.insert(label).values(LABEL_COLORS.map(color => ({ projectId, name: color, color })))
  ).resolves.toBeDefined()
})

test.each([
  { name: ' ', color: 'neutral' },
  { name: 'x'.repeat(LABEL_NAME_MAX_LENGTH + 1), color: 'neutral' },
  { name: 'Unknown colour', color: 'mauve' }
])('rejects invalid label values ($name.length chars, $color)', async ({ name, color }) => {
  const projectId = await createProject()

  await expect(
    database.insert(label).values({ projectId, name, color: color as LabelColor })
  ).rejects.toThrow()
})

test('keeps label names unique within a project, ignoring case', async () => {
  const projectId = await createProject()
  const otherProjectId = await createProject()
  await createLabel(projectId, 'Bug')

  await expect(createLabel(projectId, 'bUG')).rejects.toThrow()
  await expect(createLabel(otherProjectId, 'bug')).resolves.toBeDefined()
})

test('gives a card several labels and a label several cards', async () => {
  const projectId = await createProject()
  const first = await createCard(projectId, 1)
  const second = await createCard(projectId, 2)
  const bug = await createLabel(projectId, 'Bug')
  const ui = await createLabel(projectId, 'UI')

  await database.insert(cardLabel).values([
    { projectId, cardId: first, labelId: bug.id },
    { projectId, cardId: first, labelId: ui.id },
    { projectId, cardId: second, labelId: bug.id }
  ])

  expect(await database.select().from(cardLabel).where(eq(cardLabel.projectId, projectId))).toHaveLength(3)
  await expect(
    database.insert(cardLabel).values({ projectId, cardId: first, labelId: bug.id })
  ).rejects.toThrow()
})

test('rejects a label from another project', async () => {
  const projectId = await createProject()
  const otherProjectId = await createProject()
  const cardId = await createCard(projectId)
  const otherLabel = await createLabel(otherProjectId)

  await expect(
    database.insert(cardLabel).values({ projectId, cardId, labelId: otherLabel.id })
  ).rejects.toThrow()
  await expect(
    database.insert(cardLabel).values({ projectId: otherProjectId, cardId, labelId: otherLabel.id })
  ).rejects.toThrow()
})

test('keeps an archived label on its cards and lets it be restored', async () => {
  const projectId = await createProject()
  const cardId = await createCard(projectId)
  const bug = await createLabel(projectId)
  await database.insert(cardLabel).values({ projectId, cardId, labelId: bug.id })

  await database.update(label).set({ archivedAt: new Date() }).where(eq(label.id, bug.id))
  expect(await database.select().from(cardLabel).where(eq(cardLabel.cardId, cardId))).toHaveLength(1)

  await database.update(label).set({ archivedAt: null }).where(eq(label.id, bug.id))
  const [restored] = await database.select().from(label).where(eq(label.id, bug.id))
  expect(restored?.archivedAt).toBeNull()
})

test('refuses to delete a label in use and drops assignments with their card', async () => {
  const projectId = await createProject()
  const cardId = await createCard(projectId)
  const bug = await createLabel(projectId)
  await database.insert(cardLabel).values({ projectId, cardId, labelId: bug.id })

  await expect(database.delete(label).where(eq(label.id, bug.id))).rejects.toThrow()

  await database.delete(card).where(eq(card.id, cardId))
  expect(await database.select().from(cardLabel).where(eq(cardLabel.labelId, bug.id))).toHaveLength(0)
})
