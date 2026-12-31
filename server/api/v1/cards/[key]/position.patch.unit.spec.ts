import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import {
  CardNotFoundError,
  CardPositionTargetNotFoundError,
  moveCard
} from '#server/services/cards/move-card'
import { SectionNotFoundError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './position.patch'

vi.mock('#server/database', () => ({
  useDatabase: vi.fn()
}))

vi.mock('#server/services/cards/move-card', () => ({
  moveCard: vi.fn(),
  CardNotFoundError: class CardNotFoundError extends Error {},
  CardPositionTargetNotFoundError: class CardPositionTargetNotFoundError extends Error {}
}))

vi.mock('#server/utils/require-user', () => ({
  requireUser: vi.fn()
}))

const cardId = '4c7a097e-7539-4c7d-a216-8a63bca91432'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(body: unknown, key = 'CF-1') {
  const req = new Request(`http://localhost/api/v1/cards/${key}/position`, {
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
    context: { params: { key } }
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('moves a card relative to another card', async () => {
  const createdAt = new Date('2026-12-04T10:00:00.000Z')
  const updatedAt = new Date('2026-12-06T10:00:00.000Z')

  vi.mocked(moveCard).mockResolvedValue({
    id: cardId,
    projectId: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319',
    type: 'issue',
    estimate: 5,
    dueDate: '2028-02-29',
    priority: 'high',
    issueKind: 'bug',
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' }, typeId: '0f6d1c2e-0000-4000-8000-000000000002',
    parentCardId: null,
    number: 1,
    epicId: null,
    archivedAt: null,
    rank: 2,
    key: 'CF-1',
    title: 'Move a card',
    description: null,
    backlogSection: 'refined',
    status: 'todo',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'To Do',
    createdAt,
    updatedAt
  })

  await expect(handler(createEvent({
    backlogSection: 'refined',
    beforeCardKey: 'CF-2'
  }))).resolves.toEqual({
    id: cardId,
    key: 'CF-1',
    type: 'issue',
    estimate: 5,
    dueDate: '2028-02-29',
    priority: 'high',
    issueKind: 'bug',
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' },
    parentCardId: null,
    parentCardKey: null,
    title: 'Move a card',
    description: null,
    backlogSection: 'refined',
    status: 'todo',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'To Do',
    rank: 2,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString()
  })
  expect(moveCard).toHaveBeenCalledWith(database, authenticatedUser.id, 'CF-1', {
    backlogSection: 'refined',
    beforeCardKey: 'CF-2'
  })
})

test.each([
  { key: 'invalid', body: { backlogSection: 'ready', beforeCardKey: null }, statusCode: 404 },
  { key: 'CF-1', body: { backlogSection: '', beforeCardKey: null }, statusCode: 400 },
  { key: 'CF-1', body: { backlogSection: 'x'.repeat(37), beforeCardKey: null }, statusCode: 400 },
  { key: 'CF-1', body: { backlogSection: 'ready' }, statusCode: 400 },
  { key: 'CF-1', body: { backlogSection: 'ready', beforeCardKey: null, rank: 1 }, statusCode: 400 }
])('rejects an invalid key or body', async ({ key, body, statusCode }) => {
  await expect(handler(createEvent(body, key))).rejects.toMatchObject({ statusCode })
  expect(moveCard).not.toHaveBeenCalled()
})

test('returns not found for a missing or foreign card', async () => {
  vi.mocked(moveCard).mockRejectedValue(new CardNotFoundError())

  await expect(handler(createEvent({
    backlogSection: 'ready',
    beforeCardKey: null
  }))).rejects.toMatchObject({ statusCode: 404 })
})

test('answers 422 for a section that is not in the project', async () => {
  vi.mocked(moveCard).mockRejectedValue(new SectionNotFoundError())

  await expect(handler(createEvent({ backlogSection: 'nope', beforeCardKey: null }))).rejects.toMatchObject({ statusCode: 422 })
})

test('rejects a missing or foreign position target', async () => {
  vi.mocked(moveCard).mockRejectedValue(new CardPositionTargetNotFoundError())

  await expect(handler(createEvent({
    backlogSection: 'ready',
    beforeCardKey: 'CF-99'
  }))).rejects.toMatchObject({ statusCode: 422 })
})
