import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { addSection, SprintRuleError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './sections.post'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/sections', async importOriginal => ({
  ...await importOriginal<typeof import('#server/services/projects/sections')>(),
  addSection: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(body: unknown, id = projectId) {
  const req = new Request(`http://localhost/api/v1/projects/${id}/sections`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params: { id } } } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('adds a section with the trimmed name and answers 201', async () => {
  const created = { key: 'f2b0ff2a-a8a4-4b8b-8f43-58e4a5b8d7a1', name: 'Sprint 13', position: 2, type: 'list' as const, sprintState: null, startDate: null, endDate: null }
  vi.mocked(addSection).mockResolvedValue(created)
  const event = createEvent({ name: '  Sprint 13  ' })

  await expect(handler(event)).resolves.toEqual(created)
  expect(addSection).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, { name: 'Sprint 13' })
  expect(event.res.status).toBe(201)
})

test('accepts 50 characters and answers 400 for a blank, whitespace or 51 character name', async () => {
  vi.mocked(addSection).mockResolvedValue({ key: 'k', name: 'x', position: 0, type: 'list' as const, sprintState: null, startDate: null, endDate: null })
  await expect(handler(createEvent({ name: 'a'.repeat(50) }))).resolves.toBeDefined()

  for (const name of ['', '   ', 'a'.repeat(51), ' '.concat('a'.repeat(51))]) {
    await expect(handler(createEvent({ name }))).rejects.toMatchObject({ statusCode: 400 })
  }
  await expect(handler(createEvent({}))).rejects.toMatchObject({ statusCode: 400 })
  expect(addSection).toHaveBeenCalledTimes(1)
})

test('answers 404 for a project of someone else, and for an id that is not a uuid', async () => {
  vi.mocked(addSection).mockResolvedValue(undefined)
  await expect(handler(createEvent({ name: 'Sprint' }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent({ name: 'Sprint' }, 'missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(addSection).toHaveBeenCalledTimes(1)
})

test('passes the type on, and answers 422 when a project refuses a sprint', async () => {
  const created = { key: 'f2b0ff2a-a8a4-4b8b-8f43-58e4a5b8d7a1', name: 'Sprint 13', position: 2, type: 'sprint' as const, sprintState: 'planned' as const, startDate: null, endDate: null }
  vi.mocked(addSection).mockResolvedValue(created)

  await expect(handler(createEvent({ name: 'Sprint 13', type: 'sprint' }))).resolves.toEqual(created)
  expect(addSection).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, { name: 'Sprint 13', type: 'sprint' })

  vi.mocked(addSection).mockRejectedValue(new SprintRuleError('Sprints need a project in sprint mode'))
  await expect(handler(createEvent({ name: 'Sprint 14', type: 'sprint' }))).rejects.toMatchObject({ statusCode: 422 })
  await expect(handler(createEvent({ name: 'Sprint 14', type: 'epic' }))).rejects.toMatchObject({ statusCode: 400 })
})
