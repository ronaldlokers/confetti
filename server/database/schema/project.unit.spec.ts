import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq, inArray } from 'drizzle-orm'
import { afterAll, afterEach, expect, test } from 'vitest'

import { createDatabase } from '..'
import { user } from './auth'
import { project } from './project'
import { uniquePrefix } from '~~/test/helpers/prefix'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
const email = `project-${randomUUID()}@example.com`
const ownerId = randomUUID()
const otherOwnerId = randomUUID()
const prefix = uniquePrefix()

afterEach(async () => {
  await database.delete(project).where(inArray(project.ownerId, [ownerId, otherOwnerId]))
  await database.delete(user).where(inArray(user.id, [ownerId, otherOwnerId]))
})

afterAll(async () => {
  await database.$client.end()
})

async function createOwner() {
  await database.insert(user).values({
    id: ownerId,
    name: 'Project Owner',
    email
  })
}

test('stores a private project owned by a user', async () => {
  await createOwner()

  const [created] = await database
    .insert(project)
    .values({ ownerId, name: 'Confetti', prefix })
    .returning()

  if (!created) {
    throw new Error('Project was not returned after creation')
  }

  expect(created).toMatchObject({ ownerId, name: 'Confetti', prefix })
  expect(created.id).toBeTypeOf('string')
})

test('keeps prefixes unique across owners', async () => {
  await createOwner()
  await database.insert(user).values({ id: otherOwnerId, name: 'Other Owner', email: `other-${email}` })
  await database.insert(project).values({ ownerId, name: 'Confetti', prefix })

  for (const owner of [ownerId, otherOwnerId]) {
    await expect(
      database.insert(project).values({ ownerId: owner, name: 'Another project', prefix })
    ).rejects.toMatchObject({ cause: { constraint: 'project_prefix_unique' } })
  }
})

test('keeps an owner referenced by a project', async () => {
  await createOwner()
  await database.insert(project).values({ ownerId, name: 'Confetti', prefix })

  await expect(database.delete(user).where(eq(user.id, ownerId))).rejects.toThrow()
})

test.each([
  { name: ' ', prefix: 'CF' },
  { name: 'Confetti', prefix: 'confetti' },
  { name: 'Confetti', prefix: 'CONF1' }
])('rejects invalid project values', async (values) => {
  await createOwner()

  await expect(database.insert(project).values({ ownerId, ...values })).rejects.toThrow()
})
