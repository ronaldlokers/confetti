import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { setSectionType, SprintRuleError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './type.patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/sections', async importOriginal => ({
  ...await importOriginal<typeof import('#server/services/projects/sections')>(),
  setSectionType: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(body: unknown, id = projectId, key = 'refined') {
  const req = new Request(`http://localhost/api/v1/projects/${id}/sections/${key}/type`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params: { id, key } } } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('changes the type and answers the section', async () => {
  const changed = { key: 'refined', name: 'Refined', position: 1, type: 'sprint' as const, sprintState: 'planned' as const, startDate: null, endDate: null }
  vi.mocked(setSectionType).mockResolvedValue(changed)

  await expect(handler(createEvent({ type: 'sprint' }))).resolves.toEqual(changed)
  expect(setSectionType).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, 'refined', { type: 'sprint' })
})

test('answers 400 for a body without a known type', async () => {
  for (const body of [{}, { type: 'epic' }, { type: 1 }]) {
    await expect(handler(createEvent(body))).rejects.toMatchObject({ statusCode: 400 })
  }
  expect(setSectionType).not.toHaveBeenCalled()
})

test('answers 404 for someone else\'s project, an unknown section or an id that is not a uuid, and 422 when a rule refuses it', async () => {
  vi.mocked(setSectionType).mockResolvedValue(undefined)
  await expect(handler(createEvent({ type: 'sprint' }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent({ type: 'sprint' }, 'missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(setSectionType).toHaveBeenCalledTimes(1)

  vi.mocked(setSectionType).mockRejectedValue(new SprintRuleError('Inbox can\'t be a sprint'))
  await expect(handler(createEvent({ type: 'sprint' }, projectId, 'inbox'))).rejects.toMatchObject({ statusCode: 422 })
})
