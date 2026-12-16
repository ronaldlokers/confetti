import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { createComment } from '#server/services/cards/create-comment'
import { listComments } from '#server/services/cards/list-comments'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { requireUser } from '#server/utils/require-user'
import list from './index.get'
import create from './index.post'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/cards/create-comment', () => ({ createComment: vi.fn() }))
vi.mock('#server/services/cards/list-comments', () => ({ listComments: vi.fn() }))
vi.mock('#server/services/cards/update-card', () => ({ CardNotFoundError: class CardNotFoundError extends Error {} }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const comment = {
  id: '4c7a097e-7539-4c7d-a216-8a63bca91432',
  author: { id: 'user-id', name: 'Owner' },
  body: 'Hi',
  createdAt: '2026-12-16T10:00:00.000Z',
  editedAt: null,
  deletedAt: null,
  reactions: []
}

function createEvent(method: string, body?: unknown, key = 'CF-1') {
  const req = new Request(`http://localhost/api/v1/cards/${key}/comments`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params: { key } } } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue({} as never)
  vi.mocked(requireUser).mockResolvedValue({ id: 'user-id' } as never)
})

test('creates a comment as the requesting user and answers 201', async () => {
  vi.mocked(createComment).mockResolvedValue(comment)
  const event = createEvent('POST', { body: 'Hi' })

  await expect(create(event)).resolves.toEqual(comment)
  expect(event.res.status).toBe(201)
  expect(createComment).toHaveBeenCalledWith({}, 'user-id', 'CF-1', 'Hi')
})

test('rejects a blank body before touching the database', async () => {
  await expect(create(createEvent('POST', { body: '  ' }))).rejects.toMatchObject({ statusCode: 400 })
  expect(createComment).not.toHaveBeenCalled()
})

test('answers 404 for a card that is missing or not the user\'s', async () => {
  vi.mocked(createComment).mockRejectedValue(new CardNotFoundError())
  vi.mocked(listComments).mockResolvedValue(undefined)

  await expect(create(createEvent('POST', { body: 'Hi' }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(create(createEvent('POST', { body: 'Hi' }, 'not-a-key'))).rejects.toMatchObject({ statusCode: 404 })
  await expect(list(createEvent('GET'))).rejects.toMatchObject({ statusCode: 404 })
})

test('lists the card\'s comments for the requesting user', async () => {
  vi.mocked(listComments).mockResolvedValue([comment])

  await expect(list(createEvent('GET'))).resolves.toEqual([comment])
  expect(listComments).toHaveBeenCalledWith({}, 'user-id', 'CF-1')
})
