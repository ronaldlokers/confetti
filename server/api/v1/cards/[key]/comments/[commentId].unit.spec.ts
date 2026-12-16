import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { CommentDeletedError, CommentForbiddenError, CommentNotFoundError, deleteComment, editComment } from '#server/services/cards/change-comment'
import { requireUser } from '#server/utils/require-user'
import remove from './[commentId].delete'
import edit from './[commentId].patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/cards/change-comment', () => ({
  editComment: vi.fn(),
  deleteComment: vi.fn(),
  CommentNotFoundError: class CommentNotFoundError extends Error {},
  CommentForbiddenError: class CommentForbiddenError extends Error {},
  CommentDeletedError: class CommentDeletedError extends Error {}
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const commentId = '4c7a097e-7539-4c7d-a216-8a63bca91432'
const comment = {
  id: commentId,
  author: { id: 'user-id', name: 'Owner' },
  body: 'Hi',
  createdAt: '2026-12-16T10:00:00.000Z',
  editedAt: '2026-12-16T11:00:00.000Z',
  deletedAt: null,
  reactions: []
}

function createEvent(method: string, body?: unknown, key = 'CF-1', id = commentId) {
  const req = new Request(`http://localhost/api/v1/cards/${key}/comments/${id}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params: { key, commentId: id } } } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue({} as never)
  vi.mocked(requireUser).mockResolvedValue({ id: 'user-id' } as never)
})

test('edits and deletes as the requesting user', async () => {
  vi.mocked(editComment).mockResolvedValue(comment)
  vi.mocked(deleteComment).mockResolvedValue({ ...comment, body: null, deletedAt: comment.editedAt })

  await expect(edit(createEvent('PATCH', { body: 'Hi' }))).resolves.toEqual(comment)
  expect(editComment).toHaveBeenCalledWith({}, 'user-id', 'CF-1', commentId, 'Hi')
  await expect(remove(createEvent('DELETE'))).resolves.toMatchObject({ body: null })
  expect(deleteComment).toHaveBeenCalledWith({}, 'user-id', 'CF-1', commentId)
})

test('rejects a blank or unknown body before touching the database', async () => {
  await expect(edit(createEvent('PATCH', { body: ' ' }))).rejects.toMatchObject({ statusCode: 400 })
  await expect(edit(createEvent('PATCH', { body: 'Hi', author: 'x' }))).rejects.toMatchObject({ statusCode: 400 })
  expect(editComment).not.toHaveBeenCalled()
})

test('answers 404 for a malformed key or id without touching the database', async () => {
  await expect(edit(createEvent('PATCH', { body: 'Hi' }, 'not-a-key'))).rejects.toMatchObject({ statusCode: 404 })
  await expect(remove(createEvent('DELETE', undefined, 'CF-1', 'nope'))).rejects.toMatchObject({ statusCode: 404 })
  expect(editComment).not.toHaveBeenCalled()
  expect(deleteComment).not.toHaveBeenCalled()
})

test('maps missing, forbidden and deleted comments to 404, 403 and 409', async () => {
  for (const [error, statusCode] of [
    [new CommentNotFoundError(), 404],
    [new CommentForbiddenError('edit'), 403],
    [new CommentDeletedError(), 409]
  ] as const) {
    vi.mocked(editComment).mockRejectedValueOnce(error)
    vi.mocked(deleteComment).mockRejectedValueOnce(error)
    await expect(edit(createEvent('PATCH', { body: 'Hi' }))).rejects.toMatchObject({ statusCode })
    await expect(remove(createEvent('DELETE'))).rejects.toMatchObject({ statusCode })
  }
})
