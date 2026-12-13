import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { renameSection } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './[key].patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/sections', () => ({ renameSection: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(body: unknown, id = projectId, key = 'inbox') {
  const req = new Request(`http://localhost/api/v1/projects/${id}/sections/${key}`, {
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

test('renames a section with the trimmed name', async () => {
  const renamed = { key: 'inbox', name: 'Triage', position: 2, type: 'list' as const, sprintState: null, startDate: null, endDate: null }
  vi.mocked(renameSection).mockResolvedValue(renamed)

  await expect(handler(createEvent({ name: ' Triage ' }))).resolves.toEqual(renamed)
  expect(renameSection).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, 'inbox', { name: 'Triage' })
})

test('accepts 50 characters and answers 400 for a blank, whitespace or 51 character name', async () => {
  vi.mocked(renameSection).mockResolvedValue({ key: 'inbox', name: 'x', position: 0, type: 'list' as const, sprintState: null, startDate: null, endDate: null })
  await expect(handler(createEvent({ name: 'a'.repeat(50) }))).resolves.toBeDefined()

  for (const name of ['', '   ', 'a'.repeat(51)]) {
    await expect(handler(createEvent({ name }))).rejects.toMatchObject({ statusCode: 400 })
  }
  expect(renameSection).toHaveBeenCalledTimes(1)
})

test('answers 404 for someone else\'s project or an unknown section, and for an id that is not a uuid', async () => {
  vi.mocked(renameSection).mockResolvedValue(undefined)
  await expect(handler(createEvent({ name: 'Triage' }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent({ name: 'Triage' }, 'missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(renameSection).toHaveBeenCalledTimes(1)
})
