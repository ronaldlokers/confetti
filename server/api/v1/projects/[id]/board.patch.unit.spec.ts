import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { SectionNotFoundError, setBoardSection } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './board.patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/sections', async importOriginal => ({
  ...await importOriginal<typeof import('#server/services/projects/sections')>(),
  setBoardSection: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }
const items = [{ key: 'refined', name: 'Refined', position: 0, type: 'list' as const, sprintState: null, startDate: null, endDate: null }, { key: 'ready', name: 'Ready', position: 1, type: 'list' as const, sprintState: null, startDate: null, endDate: null }]

function createEvent(body: unknown, id = projectId) {
  const req = new Request(`http://localhost/api/v1/projects/${id}/board`, {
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

test('sets the section that feeds the board and answers the sections in their new order', async () => {
  vi.mocked(setBoardSection).mockResolvedValue({ boardSectionKey: 'refined', items })

  await expect(handler(createEvent({ sectionKey: 'refined' }))).resolves.toEqual({ boardSectionKey: 'refined', items })
  expect(setBoardSection).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, { sectionKey: 'refined' })
})

test('answers 400 for a body without a section key', async () => {
  for (const body of [{}, { sectionKey: 3 }, { sectionKey: '' }, { sectionKey: 'a'.repeat(37) }]) {
    await expect(handler(createEvent(body))).rejects.toMatchObject({ statusCode: 400 })
  }
  expect(setBoardSection).not.toHaveBeenCalled()
})

test('answers 404 for someone else\'s project or an id that is not a uuid, and 422 for an unknown section', async () => {
  vi.mocked(setBoardSection).mockResolvedValue(undefined)
  await expect(handler(createEvent({ sectionKey: 'ready' }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent({ sectionKey: 'ready' }, 'missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(setBoardSection).toHaveBeenCalledTimes(1)

  vi.mocked(setBoardSection).mockRejectedValue(new SectionNotFoundError())
  await expect(handler(createEvent({ sectionKey: 'nope' }))).rejects.toMatchObject({ statusCode: 422 })
})
