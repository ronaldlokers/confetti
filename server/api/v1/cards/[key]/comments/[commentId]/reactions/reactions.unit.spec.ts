import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { CommentDeletedError } from '#server/services/cards/change-comment'
import { setReaction } from '#server/services/cards/react-to-comment'
import { requireUser } from '#server/utils/require-user'
import remove from './[emoji].delete'
import add from './[emoji].put'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/cards/react-to-comment', () => ({ setReaction: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const commentId = '4c7a097e-7539-4c7d-a216-8a63bca91432'

function createEvent(method: string, emoji: string, id = commentId) {
  const req = new Request(`http://localhost/api/v1/cards/CF-1/comments/${id}/reactions/${emoji}`, { method })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params: { key: 'CF-1', commentId: id, emoji } } } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue({} as never)
  vi.mocked(requireUser).mockResolvedValue({ id: 'user-id' } as never)
})

test('adds and removes the requesting user\'s reaction with the decoded emoji', async () => {
  vi.mocked(setReaction).mockResolvedValue({ id: commentId } as never)

  await expect(add(createEvent('PUT', encodeURIComponent('❤️')))).resolves.toEqual({ id: commentId })
  expect(setReaction).toHaveBeenCalledWith({}, 'user-id', 'CF-1', commentId, '❤️', true)
  await remove(createEvent('DELETE', encodeURIComponent('👍')))
  expect(setReaction).toHaveBeenLastCalledWith({}, 'user-id', 'CF-1', commentId, '👍', false)
})

test('refuses an emoji outside the allowed set before touching the database', async () => {
  for (const emoji of ['a', encodeURIComponent('🇳🇱'), encodeURIComponent('👍👍')]) {
    await expect(add(createEvent('PUT', emoji))).rejects.toMatchObject({ statusCode: 400 })
  }
  expect(setReaction).not.toHaveBeenCalled()
})

test('answers 404 for a malformed id and 409 for a deleted comment', async () => {
  await expect(add(createEvent('PUT', encodeURIComponent('👍'), 'nope'))).rejects.toMatchObject({ statusCode: 404 })
  vi.mocked(setReaction).mockRejectedValue(new CommentDeletedError())
  await expect(add(createEvent('PUT', encodeURIComponent('👍')))).rejects.toMatchObject({ statusCode: 409 })
})
