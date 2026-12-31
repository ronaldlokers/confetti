import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import {
  BacklogCardsConflictError,
  BacklogCardsNotFoundError,
  moveBacklogCards
} from '#server/services/cards/move-backlog-cards'
import { SectionNotFoundError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './cards.patch'

vi.mock('#server/database', () => ({
  useDatabase: vi.fn()
}))

vi.mock('#server/services/cards/move-backlog-cards', () => ({
  moveBacklogCards: vi.fn(),
  BacklogCardsConflictError: class BacklogCardsConflictError extends Error {},
  BacklogCardsNotFoundError: class BacklogCardsNotFoundError extends Error {}
}))

vi.mock('#server/utils/require-user', () => ({
  requireUser: vi.fn()
}))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const cardId = '4c7a097e-7539-4c7d-a216-8a63bca91432'
const database = {}
const authenticatedUser = { id: 'user-id' }
const input = {
  fromSection: 'refined' as const,
  toSection: 'ready' as const,
  cardKeys: ['CF-12']
}

function createEvent(body: unknown, id = projectId) {
  const req = new Request(`http://localhost/api/v1/projects/${id}/backlog/cards`, {
    method: 'PATCH',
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
    context: { params: { id } }
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('moves the exact backlog cards for an owned project', async () => {
  const createdAt = new Date('2026-12-04T10:00:00.000Z')
  const updatedAt = new Date('2026-12-06T10:00:00.000Z')

  vi.mocked(moveBacklogCards).mockResolvedValue([{
    id: cardId,
    projectId,
    type: 'issue',
    estimate: 5,
    dueDate: '2028-02-29',
    priority: 'high',
    issueKind: 'bug',
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' },
    typeId: '0f6d1c2e-0000-4000-8000-000000000002',
    parentCardId: null,
    number: 12,
    epicId: null,
    archivedAt: null,
    rank: 2,
    key: 'CF-12',
    title: 'Move a boundary',
    description: null,
    backlogSection: 'ready',
    status: 'todo',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'To Do',
    createdAt,
    updatedAt
  }])

  await expect(handler(createEvent(input))).resolves.toEqual({
    cards: [{
      id: cardId,
      key: 'CF-12',
      type: 'issue',
      estimate: 5,
      dueDate: '2028-02-29',
      priority: 'high',
      issueKind: 'bug',
      cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' },
      parentCardId: null,
      parentCardKey: null,
      title: 'Move a boundary',
      backlogSection: 'ready',
      status: 'todo',
      statusId: '0f6d1c2e-0000-4000-8000-000000000001',
      statusName: 'To Do',
      rank: 2,
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString()
    }]
  })
  expect(moveBacklogCards).toHaveBeenCalledWith(
    database,
    authenticatedUser.id,
    projectId,
    input
  )
})

test.each([
  { id: 'invalid', body: input, statusCode: 404 },
  { id: projectId, body: { ...input, cardKeys: [] }, statusCode: 400 },
  { id: projectId, body: { ...input, cardKeys: ['CF-12', 'CF-12'] }, statusCode: 400 },
  { id: projectId, body: { ...input, cardKeys: ['invalid'] }, statusCode: 400 },
  { id: projectId, body: { ...input, rank: 1 }, statusCode: 400 }
])('rejects an invalid project or body', async ({ id, body, statusCode }) => {
  await expect(handler(createEvent(body, id))).rejects.toMatchObject({ statusCode })
  expect(moveBacklogCards).not.toHaveBeenCalled()
})

test.each([
  { error: new BacklogCardsNotFoundError(), statusCode: 404 },
  { error: new BacklogCardsConflictError(), statusCode: 409 },
  { error: new SectionNotFoundError(), statusCode: 422 }
])('maps movement errors to $statusCode', async ({ error, statusCode }) => {
  vi.mocked(moveBacklogCards).mockRejectedValue(error)

  await expect(handler(createEvent(input))).rejects.toMatchObject({ statusCode })
})

test('rejects anonymous requests before reading input', async () => {
  const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 })

  vi.mocked(requireUser).mockRejectedValue(unauthorized)

  await expect(handler(createEvent(input))).rejects.toBe(unauthorized)
  expect(moveBacklogCards).not.toHaveBeenCalled()
})
