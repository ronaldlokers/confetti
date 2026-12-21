import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { asc, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, expect, test } from 'vitest'

import { createDatabase } from '..'
import {
  CUSTOM_FIELD_NAME_MAX_LENGTH,
  CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH,
  CUSTOM_FIELD_TYPES,
  type CustomFieldType
} from '../../../shared/constants/project'
import { user } from './auth'
import { customField, customFieldOption } from './custom-field'
import { project } from './project'
import { uniquePrefix } from '~~/test/helpers/prefix'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
const ownerId = randomUUID()
const email = `custom-field-${randomUUID()}@example.com`
let projectIds: string[] = []

async function createProject() {
  const [created] = await database
    .insert(project)
    .values({ ownerId, name: 'Fields', prefix: uniquePrefix() })
    .returning({ id: project.id })
  projectIds.push(created!.id)
  return created!.id
}

async function createField(projectId: string, values: Partial<typeof customField.$inferInsert> = {}) {
  const [created] = await database
    .insert(customField)
    .values({ projectId, name: 'Stage', type: 'single_select', position: 1, ...values })
    .returning()
  return created!
}

function optionsOf(fieldId: string) {
  return database
    .select({ id: customFieldOption.id, name: customFieldOption.name })
    .from(customFieldOption)
    .where(eq(customFieldOption.fieldId, fieldId))
    .orderBy(asc(customFieldOption.position))
}

beforeEach(async () => {
  await database.insert(user).values({ id: ownerId, name: 'Field Owner', email })
})

afterEach(async () => {
  for (const projectId of projectIds) {
    await database.delete(project).where(eq(project.id, projectId))
  }
  projectIds = []
  await database.delete(user).where(eq(user.id, ownerId))
})

afterAll(async () => {
  await database.$client.end()
})

test('leaves a project without fields until one is added', async () => {
  const projectId = await createProject()

  expect(await database.select().from(customField).where(eq(customField.projectId, projectId))).toEqual([])
})

test('stores every field type in position order, with a currency only on currency fields', async () => {
  const projectId = await createProject()

  await database.insert(customField).values(
    CUSTOM_FIELD_TYPES.map((type, index) => ({
      projectId,
      name: type,
      type,
      currency: type === 'currency' ? 'JPY' : null,
      position: index + 1
    }))
  )

  const stored = await database
    .select({ type: customField.type, currency: customField.currency, archivedAt: customField.archivedAt })
    .from(customField)
    .where(eq(customField.projectId, projectId))
    .orderBy(asc(customField.position))
  expect(stored).toEqual(
    CUSTOM_FIELD_TYPES.map(type => ({ type, currency: type === 'currency' ? 'JPY' : null, archivedAt: null }))
  )
})

test.each([
  { case: 'a blank name', values: { name: ' ' } },
  { case: 'a name that is too long', values: { name: 'x'.repeat(CUSTOM_FIELD_NAME_MAX_LENGTH + 1) } },
  { case: 'an unknown type', values: { type: 'formula' as CustomFieldType } },
  { case: 'a position below 1', values: { position: 0 } },
  { case: 'a currency field without a currency', values: { type: 'currency' as const } },
  { case: 'a currency on another type', values: { type: 'number' as const, currency: 'EUR' } },
  { case: 'a lowercase currency code', values: { type: 'currency' as const, currency: 'eur' } },
  { case: 'a currency code of the wrong length', values: { type: 'currency' as const, currency: 'EU' } }
])('rejects $case', async ({ values }) => {
  const projectId = await createProject()

  await expect(createField(projectId, values)).rejects.toThrow()
})

test('keeps field names unique within a project, ignoring case, archived fields included', async () => {
  const projectId = await createProject()
  const otherProjectId = await createProject()
  await createField(projectId, { name: 'Offer', type: 'currency', currency: 'EUR', archivedAt: new Date() })

  await expect(createField(projectId, { name: 'oFFER', position: 2 })).rejects.toThrow()
  await expect(createField(otherProjectId, { name: 'offer' })).resolves.toBeDefined()
})

test('keeps options in order and their ids when renamed', async () => {
  const projectId = await createProject()
  const field = await createField(projectId)
  await database.insert(customFieldOption).values([
    { fieldId: field.id, name: 'Interview', position: 2 },
    { fieldId: field.id, name: 'Applied', position: 1 }
  ])
  const [applied, interview] = await optionsOf(field.id)

  await database.update(customFieldOption).set({ name: 'Screening' }).where(eq(customFieldOption.id, applied!.id))

  expect(await optionsOf(field.id)).toEqual([
    { id: applied!.id, name: 'Screening' },
    { id: interview!.id, name: 'Interview' }
  ])
})

test.each([
  { case: 'a blank name', name: ' ', position: 1 },
  { case: 'a name that is too long', name: 'x'.repeat(CUSTOM_FIELD_OPTION_NAME_MAX_LENGTH + 1), position: 1 },
  { case: 'a position below 1', name: 'Applied', position: 0 }
])('rejects an option with $case', async ({ name, position }) => {
  const projectId = await createProject()
  const field = await createField(projectId)

  await expect(database.insert(customFieldOption).values({ fieldId: field.id, name, position })).rejects.toThrow()
})

test('keeps option names unique within a field, ignoring case', async () => {
  const projectId = await createProject()
  const stage = await createField(projectId)
  const source = await createField(projectId, { name: 'Source', position: 2 })
  await database.insert(customFieldOption).values({ fieldId: stage.id, name: 'Offer', position: 1 })

  await expect(
    database.insert(customFieldOption).values({ fieldId: stage.id, name: 'offer', position: 2 })
  ).rejects.toThrow()
  await expect(
    database.insert(customFieldOption).values({ fieldId: source.id, name: 'offer', position: 1 })
  ).resolves.toBeDefined()
})

test('keeps the options of an archived field and lets it be restored', async () => {
  const projectId = await createProject()
  const field = await createField(projectId)
  await database.insert(customFieldOption).values({ fieldId: field.id, name: 'Applied', position: 1 })

  await database.update(customField).set({ archivedAt: new Date() }).where(eq(customField.id, field.id))
  expect(await optionsOf(field.id)).toHaveLength(1)

  await database.update(customField).set({ archivedAt: null }).where(eq(customField.id, field.id))
  const [restored] = await database.select().from(customField).where(eq(customField.id, field.id))
  expect(restored?.archivedAt).toBeNull()
})

test('drops options with their field and fields with their project', async () => {
  const projectId = await createProject()
  const deleted = await createField(projectId)
  const kept = await createField(projectId, { name: 'Source', position: 2 })
  await database.insert(customFieldOption).values([
    { fieldId: deleted.id, name: 'Applied', position: 1 },
    { fieldId: kept.id, name: 'Referral', position: 1 }
  ])

  await database.delete(customField).where(eq(customField.id, deleted.id))
  expect(await optionsOf(deleted.id)).toHaveLength(0)
  expect(await optionsOf(kept.id)).toHaveLength(1)

  await database.delete(project).where(eq(project.id, projectId))
  expect(await database.select().from(customField).where(eq(customField.projectId, projectId))).toHaveLength(0)
  expect(await optionsOf(kept.id)).toHaveLength(0)
})
