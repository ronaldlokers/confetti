import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { getProject } from '#server/services/projects/get-project'
import { requireUser } from '#server/utils/require-user'
import handler from './[id].get'

vi.mock('#server/database', () => ({
  useDatabase: vi.fn()
}))

vi.mock('#server/services/projects/get-project', () => ({
  getProject: vi.fn()
}))

vi.mock('#server/utils/require-user', () => ({
  requireUser: vi.fn()
}))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(id = projectId) {
  return {
    req: new Request(`http://localhost/api/v1/projects/${id}`),
    url: new URL(`http://localhost/api/v1/projects/${id}`),
    res: {
      status: 200,
      headers: new Headers()
    },
    context: { params: { id } }
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('returns an owned project', async () => {
  const createdAt = new Date('2026-12-03T10:00:00.000Z')
  const updatedAt = new Date('2026-12-03T11:00:00.000Z')

  vi.mocked(getProject).mockResolvedValue({
    id: projectId,
    ownerId: authenticatedUser.id,
    name: 'Confetti',
    prefix: 'CF',
    boardSectionKey: 'ready',
    mode: 'kanban',
    lastCardNumber: 0,
    archivedAt: null,
    role: 'viewer',
    createdAt,
    updatedAt,
    openIssues: 5,
    inProgressIssues: 2,
    doneIssues: 3,
    cardTypes: []
  })

  await expect(handler(createEvent())).resolves.toEqual({
    id: projectId,
    name: 'Confetti',
    prefix: 'CF',
    boardSectionKey: 'ready',
    mode: 'kanban',
    archivedAt: null,
    role: 'viewer',
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    openIssues: 5,
    inProgressIssues: 2,
    doneIssues: 3,
    cardTypes: []
  })
  expect(getProject).toHaveBeenCalledWith(database, projectId, authenticatedUser.id)
})

test.each(['missing-project', projectId])(
  'returns not found without exposing project access for %s',
  async (id) => {
    await expect(handler(createEvent(id))).rejects.toMatchObject({ statusCode: 404 })

    if (id === projectId) {
      expect(getProject).toHaveBeenCalledWith(database, projectId, authenticatedUser.id)
    } else {
      expect(getProject).not.toHaveBeenCalled()
    }
  }
)
