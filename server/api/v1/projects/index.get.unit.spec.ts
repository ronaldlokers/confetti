import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '../../../database'
import { listProjects } from '../../../services/projects/list-projects'
import { requireUser } from '../../../utils/require-user'
import handler from './index.get'

vi.mock('../../../database', () => ({
  useDatabase: vi.fn()
}))

vi.mock('../../../services/projects/list-projects', () => ({
  listProjects: vi.fn()
}))

vi.mock('../../../utils/require-user', () => ({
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
    createdAt,
    updatedAt
  }])

  await expect(handler(event)).resolves.toEqual([{
    id: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319',
    name: 'Confetti',
    prefix: 'CF',
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString()
  }])
  expect(listProjects).toHaveBeenCalledWith(database, authenticatedUser.id)
})

test('rejects anonymous requests before listing projects', async () => {
  const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 })

  vi.mocked(requireUser).mockRejectedValue(unauthorized)

  await expect(handler(event)).rejects.toBe(unauthorized)
  expect(listProjects).not.toHaveBeenCalled()
})
