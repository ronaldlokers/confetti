import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import {
  createProject,
  CreateProjectForbiddenError,
  ProjectPrefixConflictError
} from '#server/services/projects/create-project'
import { requireUser } from '#server/utils/require-user'
import handler from './index.post'

vi.mock('#server/database', () => ({
  useDatabase: vi.fn()
}))

vi.mock('#server/services/projects/create-project', () => ({
  createProject: vi.fn(),
  CreateProjectForbiddenError: class CreateProjectForbiddenError extends Error {},
  ProjectPrefixConflictError: class ProjectPrefixConflictError extends Error {}
}))

vi.mock('#server/utils/require-user', () => ({
  requireUser: vi.fn()
}))

const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(body: unknown) {
  const req = new Request('http://localhost/api/v1/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })

  return {
    req,
    url: new URL(req.url),
    res: {
      status: 200,
      headers: new Headers()
    },
    context: {}
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('creates a private project for the authenticated user', async () => {
  const event = createEvent({ name: ' Confetti ', prefix: ' cf ' })
  const createdAt = new Date('2026-11-20T01:00:00.000Z')
  const updatedAt = new Date('2026-11-20T01:00:01.000Z')

  vi.mocked(createProject).mockResolvedValue({
    id: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319',
    ownerId: authenticatedUser.id,
    name: 'Confetti',
    prefix: 'CF',
    boardSectionKey: 'ready',
    mode: 'kanban',
    lastCardNumber: 0,
    archivedAt: null,
    createdAt,
    updatedAt
  })

  await expect(handler(event)).resolves.toEqual({
    id: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319',
    name: 'Confetti',
    prefix: 'CF',
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString()
  })
  expect(event.res.status).toBe(201)
  expect(createProject).toHaveBeenCalledWith(database, authenticatedUser.id, {
    name: 'Confetti',
    prefix: 'CF'
  }, undefined)
})

test('rejects anonymous requests before reading input', async () => {
  const event = createEvent({ name: 'Confetti', prefix: 'CF' })
  const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 })

  vi.mocked(requireUser).mockRejectedValue(unauthorized)

  await expect(handler(event)).rejects.toBe(unauthorized)
  expect(createProject).not.toHaveBeenCalled()
})

test('rejects invalid input', async () => {
  const event = createEvent({ name: '', prefix: 'not valid' })

  await expect(handler(event)).rejects.toMatchObject({ status: 400 })
  expect(createProject).not.toHaveBeenCalled()
})

test('reports a duplicate prefix as a conflict', async () => {
  const event = createEvent({ name: 'Confetti', prefix: 'CF' })

  vi.mocked(createProject).mockRejectedValue(new ProjectPrefixConflictError())

  await expect(handler(event)).rejects.toMatchObject({
    status: 409,
    statusText: 'Conflict'
  })
})

test('refuses a token that may not create projects', async () => {
  const token = { id: 'token-id', kind: 'token' as const, ownerId: 'user-id', canCreateProjects: false, projects: [] }
  const event = { ...createEvent({ name: 'Confetti', prefix: 'CF' }), context: { apiToken: token } }

  await expect(handler(event)).rejects.toMatchObject({ status: 403 })
  expect(createProject).not.toHaveBeenCalled()

  // The permission can also be gone by the time the project is made.
  event.context.apiToken.canCreateProjects = true
  vi.mocked(createProject).mockRejectedValue(new CreateProjectForbiddenError())
  await expect(handler(event)).rejects.toMatchObject({ status: 403 })
})
