import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, expect, test } from 'vitest'

import { createDatabase } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { project } from '#server/database/schema/project'
import { allocateCardNumberAndRank } from './allocate-card-number-and-rank'
import { createDefaultSections } from '#server/services/projects/sections'
import { uniquePrefix } from '~~/test/helpers/prefix'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
const ownerId = randomUUID()
let projectId: string

beforeEach(async () => {
  await database.insert(user).values({
    id: ownerId,
    name: 'Card Owner',
    email: `card-allocation-${ownerId}@example.com`
  })

  const [createdProject] = await database
    .insert(project)
    .values({ ownerId, name: 'Confetti', prefix: uniquePrefix() })
    .returning({ id: project.id })

  if (!createdProject) {
    throw new Error('Project was not returned after creation')
  }

  await createDefaultSections(database, createdProject.id)

  projectId = createdProject.id
})

afterEach(async () => {
  await database.delete(card).where(eq(card.projectId, projectId))
  await database.delete(project).where(eq(project.id, projectId))
  await database.delete(user).where(eq(user.id, ownerId))
})

afterAll(async () => {
  await database.$client.end()
})

test('allocates unique card numbers and ranks during concurrent creation', async () => {
  const createCard = (title: string) => database.transaction(async (transaction) => {
    const allocation = await allocateCardNumberAndRank(transaction, projectId)

    return transaction
      .insert(card)
      .values({ projectId, title, ...allocation })
      .returning({ number: card.number, rank: card.rank })
  })

  const created = (await Promise.all([createCard('First card'), createCard('Second card')])).flat()

  expect(created).toEqual(expect.arrayContaining([
    { number: 1, rank: 1 },
    { number: 2, rank: 2 }
  ]))
})
