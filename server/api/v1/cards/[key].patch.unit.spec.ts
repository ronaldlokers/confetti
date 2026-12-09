import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { CardNotFoundError, updateCard } from '#server/services/cards/update-card'
import { requireUser } from '#server/utils/require-user'
import handler from './[key].patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/cards/update-card', () => ({
  updateCard: vi.fn(),
  CardNotFoundError: class CardNotFoundError extends Error {}
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const database = {}
const authenticatedUser = { id: 'user-id' }
const cardId = '4c7a097e-7539-4c7d-a216-8a63bca91432'

function createEvent(body: unknown, key = 'CF-1') {
  const req = new Request(`http://localhost/api/v1/cards/${key}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })

  return {
    req,
    url: new URL(req.url),
    res: { status: 200, headers: new Headers() },
    context: { params: { key } }
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('updates card details and status', async () => {
  const createdAt = new Date('2026-12-04T10:00:00.000Z')
  const updatedAt = new Date('2026-12-06T10:00:00.000Z')
  vi.mocked(updateCard).mockResolvedValue({
    id: cardId,
    projectId: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319',
    type: 'issue',
    parentCardId: null,
    number: 1,
    rank: 2,
    key: 'CF-1',
    title: 'Updated title',
    description: 'Updated description',
    backlogSection: 'ready',
    status: 'in_progress',
    createdAt,
    updatedAt
  })

  await expect(handler(createEvent({
    title: 'Updated title',
    description: 'Updated description',
    status: 'in_progress'
  }))).resolves.toMatchObject({
    key: 'CF-1',
    title: 'Updated title',
    description: 'Updated description',
    status: 'in_progress'
  })
  expect(updateCard).toHaveBeenCalledWith(database, authenticatedUser.id, 'CF-1', {
    title: 'Updated title',
    description: 'Updated description',
    status: 'in_progress'
  })
})

test.each([
  { key: 'invalid', body: { status: 'in_progress' }, statusCode: 404 },
  { key: 'CF-1', body: { status: 'invalid' }, statusCode: 400 },
  { key: 'CF-1', body: {}, statusCode: 400 }
])('rejects invalid update requests', async ({ key, body, statusCode }) => {
  await expect(handler(createEvent(body, key))).rejects.toMatchObject({ statusCode })
  expect(updateCard).not.toHaveBeenCalled()
})

test('returns not found for a missing or foreign card', async () => {
  vi.mocked(updateCard).mockRejectedValue(new CardNotFoundError())

  await expect(handler(createEvent({ status: 'done' }))).rejects.toMatchObject({ statusCode: 404 })
})
