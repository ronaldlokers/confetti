import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { setProjectMode, SprintRuleError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './mode.patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/sections', async importOriginal => ({
  ...await importOriginal<typeof import('#server/services/projects/sections')>(),
  setProjectMode: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }
const items = [{ key: 'ready', name: 'Ready', position: 0, type: 'list' as const, sprintState: null, startDate: null, endDate: null }]

function createEvent(body: unknown, id = projectId) {
  const req = new Request(`http://localhost/api/v1/projects/${id}/mode`, {
    method: 'PATCH',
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

test('sets the mode and answers it with the sections', async () => {
  vi.mocked(setProjectMode).mockResolvedValue({ mode: 'sprints', boardSectionKey: 'ready', items })

  await expect(handler(createEvent({ mode: 'sprints' }))).resolves.toEqual({ mode: 'sprints', boardSectionKey: 'ready', items })
  expect(setProjectMode).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, { mode: 'sprints' })
})

test('answers 400 for a body without a known mode', async () => {
  for (const body of [{}, { mode: 'scrum' }, { mode: 3 }]) {
    await expect(handler(createEvent(body))).rejects.toMatchObject({ statusCode: 400 })
  }
  expect(setProjectMode).not.toHaveBeenCalled()
})

test('answers 404 for someone else\'s project or an id that is not a uuid, and 422 while a sprint is active', async () => {
  vi.mocked(setProjectMode).mockResolvedValue(undefined)
  await expect(handler(createEvent({ mode: 'sprints' }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent({ mode: 'sprints' }, 'missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(setProjectMode).toHaveBeenCalledTimes(1)

  vi.mocked(setProjectMode).mockRejectedValue(new SprintRuleError('Complete the active sprint before you switch to kanban'))
  await expect(handler(createEvent({ mode: 'kanban' }))).rejects.toMatchObject({ statusCode: 422 })
})
