import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { listProjects } from '#server/services/projects/list-projects'
import { requireUser } from '#server/utils/require-user'
import handler from './index.get'

vi.mock('#server/database', () => ({
  useDatabase: vi.fn()
}))

vi.mock('#server/services/projects/list-projects', () => ({
  listProjects: vi.fn()
}))

vi.mock('#server/utils/require-user', () => ({
  requireUser: vi.fn()
}))

const database = {}
const authenticatedUser = { id: 'user-id' }
const event = {
  req: new Request('http://localhost/api/v1/projects'),
  url: new URL('http://localhost/api/v1/projects'),
  res: {
    status: 200,
    headers: new Headers()
  },
  context: {}
} satisfies RequestEvent

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('lists projects for the authenticated user', async () => {
  const createdAt = new Date('2026-12-03T10:00:00.000Z')
  const updatedAt = new Date('2026-12-03T11:00:00.000Z')

  vi.mocked(listProjects).mockResolvedValue([{
    id: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319',
    ownerId: authenticatedUser.id,
    name: 'Confetti',
    prefix: 'CF',
    boardSectionKey: 'ready',
    mode: 'kanban',
    lastCardNumber: 0,
    archivedAt: null,
    role: 'viewer',
    ownerName: 'Mila Bakker',
    createdAt,
    updatedAt,
    openIssues: 4,
    inProgressIssues: 1,
    doneIssues: 2,
    epics: 3,
    lastActivityAt: new Date('2026-12-04T09:00:00.000Z'),
    inProgressCard: { key: 'CF-7', title: 'Query card events' }
  }])

  await expect(handler(event)).resolves.toEqual([{
    id: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319',
    name: 'Confetti',
    prefix: 'CF',
    boardSectionKey: 'ready',
    mode: 'kanban',
    archivedAt: null,
    role: 'viewer',
    owner: { name: 'Mila Bakker' },
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    openIssues: 4,
    inProgressIssues: 1,
    doneIssues: 2,
    epics: 3,
    lastActivityAt: '2026-12-04T09:00:00.000Z',
    inProgressCard: { key: 'CF-7', title: 'Query card events' }
  }])
  expect(listProjects).toHaveBeenCalledWith(database, authenticatedUser.id, undefined, false)
})

test('rejects anonymous requests before listing projects', async () => {
  const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 })

  vi.mocked(requireUser).mockRejectedValue(unauthorized)

  await expect(handler(event)).rejects.toBe(unauthorized)
  expect(listProjects).not.toHaveBeenCalled()
})
