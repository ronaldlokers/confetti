import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { deleteSection, SectionDestinationError, SectionProtectedError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './[key].delete'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/sections', async () => ({
  ...await vi.importActual<object>('#server/services/projects/sections'),
  deleteSection: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(query = '', id = projectId, key = 'sprint') {
  const req = new Request(`http://localhost/api/v1/projects/${id}/sections/${key}${query}`, { method: 'DELETE' })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params: { id, key } } } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('deletes the section with the destination from the query and answers the remaining sections', async () => {
  const items = [{ key: 'inbox', name: 'Inbox', position: 0, type: 'list' as const, sprintState: null, startDate: null, endDate: null }]
  vi.mocked(deleteSection).mockResolvedValue({ items, movedCards: 2 } as never)

  await expect(handler(createEvent('?destinationKey=inbox'))).resolves.toEqual({ items, movedCards: 2 })
  expect(deleteSection).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, 'sprint', { destinationKey: 'inbox' })
})

test('answers 422 with the reason for Inbox, the board section and a bad destination', async () => {
  vi.mocked(deleteSection).mockRejectedValueOnce(new SectionProtectedError(false))
  await expect(handler(createEvent('', projectId, 'inbox'))).rejects.toMatchObject({ statusCode: 422, statusMessage: 'Inbox can\'t be deleted' })
  vi.mocked(deleteSection).mockRejectedValueOnce(new SectionProtectedError(true))
  await expect(handler(createEvent('', projectId, 'ready'))).rejects.toMatchObject({ statusCode: 422, statusMessage: 'The section that feeds the board can\'t be deleted' })
  vi.mocked(deleteSection).mockRejectedValueOnce(new SectionDestinationError('Choose a section to move the cards to'))
  await expect(handler(createEvent())).rejects.toMatchObject({ statusCode: 422, statusMessage: 'Choose a section to move the cards to' })
})

test('answers 404 for someone else\'s project, an unknown section and an id that is not a uuid', async () => {
  vi.mocked(deleteSection).mockResolvedValue(undefined)
  await expect(handler(createEvent())).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent('', 'missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(deleteSection).toHaveBeenCalledTimes(1)
})
