import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { moveSection, SectionPinnedError, SectionPositionTargetNotFoundError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './position.patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/sections', async importOriginal => ({
  ...await importOriginal<typeof import('#server/services/projects/sections')>(),
  moveSection: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }
const items = [{ key: 'inbox', name: 'Inbox', position: 0, type: 'list' as const, sprintState: null, startDate: null, endDate: null }, { key: 'ready', name: 'Ready', position: 1, type: 'list' as const, sprintState: null, startDate: null, endDate: null }]

function createEvent(body: unknown, id = projectId, key = 'inbox') {
  const req = new Request(`http://localhost/api/v1/projects/${id}/sections/${key}/position`, {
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

test('moves a section and answers the sections in their new order', async () => {
  vi.mocked(moveSection).mockResolvedValue(items)

  await expect(handler(createEvent({ beforeKey: 'ready' }))).resolves.toEqual({ items })
  expect(moveSection).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, 'inbox', { beforeKey: 'ready' })
  await expect(handler(createEvent({ beforeKey: null }))).resolves.toEqual({ items })
})

test('answers 400 for a body without beforeKey or with a wrong one', async () => {
  for (const body of [{}, { beforeKey: 3 }, { beforeKey: '' }, { beforeKey: 'a'.repeat(37) }]) {
    await expect(handler(createEvent(body))).rejects.toMatchObject({ statusCode: 400 })
  }
  expect(moveSection).not.toHaveBeenCalled()
})

test('answers 404 for someone else\'s project, an unknown section or an id that is not a uuid, and 422 for an unknown target', async () => {
  vi.mocked(moveSection).mockResolvedValue(undefined)
  await expect(handler(createEvent({ beforeKey: null }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent({ beforeKey: null }, 'missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(moveSection).toHaveBeenCalledTimes(1)

  vi.mocked(moveSection).mockRejectedValue(new SectionPositionTargetNotFoundError())
  await expect(handler(createEvent({ beforeKey: 'nope' }))).rejects.toMatchObject({ statusCode: 422 })
})

test('answers 422 with the reason when the move would unpin the section that feeds the board', async () => {
  vi.mocked(moveSection).mockRejectedValue(new SectionPinnedError())
  await expect(handler(createEvent({ beforeKey: 'ready' }))).rejects.toMatchObject({ statusCode: 422, statusMessage: 'The section that feeds the board stays at the top' })
})
