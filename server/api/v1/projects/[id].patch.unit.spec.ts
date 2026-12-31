import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { getProject } from '#server/services/projects/get-project'
import { renameProject } from '#server/services/projects/update-project'
import { requireUser } from '#server/utils/require-user'
import handler from './[id].patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/get-project', () => ({ getProject: vi.fn() }))
vi.mock('#server/services/projects/update-project', () => ({ renameProject: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(body: unknown, id = projectId) {
  const req = new Request(`http://localhost/api/v1/projects/${id}`, {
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

test('renames the project and answers its detail', async () => {
  vi.mocked(renameProject).mockResolvedValue(true)
  vi.mocked(getProject).mockResolvedValue({
    id: projectId, ownerId: authenticatedUser.id, role: 'owner', name: 'Sprinkles', prefix: 'CF', boardSectionKey: 'ready', mode: 'kanban',
    createdAt: new Date('2026-12-03T10:00:00.000Z'), updatedAt: new Date('2026-12-04T10:00:00.000Z'),
    openIssues: 2, inProgressIssues: 1, doneIssues: 3, cardTypes: []
  } as never)

  const result = await handler(createEvent({ name: ' Sprinkles ' }))

  expect(renameProject).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, { name: 'Sprinkles' })
  expect(result).toEqual({
    id: projectId, name: 'Sprinkles', prefix: 'CF', boardSectionKey: 'ready', mode: 'kanban',
    archivedAt: null,
    role: 'owner',
    createdAt: '2026-12-03T10:00:00.000Z', updatedAt: '2026-12-04T10:00:00.000Z',
    openIssues: 2, inProgressIssues: 1, doneIssues: 3, cardTypes: []
  })
})

test('answers 400 for an invalid name and for a body that carries a prefix', async () => {
  for (const body of [{}, { name: '' }, { name: '   ' }, { name: 'C'.repeat(101) }, { name: 'Confetti', prefix: 'ZZ' }]) {
    await expect(handler(createEvent(body))).rejects.toMatchObject({ statusCode: 400 })
  }
  expect(renameProject).not.toHaveBeenCalled()
})

test('answers 404 for someone else\'s project or an id that is not a uuid', async () => {
  vi.mocked(renameProject).mockResolvedValue(false)
  await expect(handler(createEvent({ name: 'Stolen' }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent({ name: 'Stolen' }, 'missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(renameProject).toHaveBeenCalledTimes(1)
  expect(getProject).not.toHaveBeenCalled()
})
