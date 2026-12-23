import { beforeEach, expect, test, vi } from 'vitest'

import { requireUser } from '#server/utils/require-user'
import join from './join.post'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(requireUser).mockRejectedValue(Object.assign(new Error('Forbidden'), { statusCode: 403 }))
})

test('joining refuses an API token', async () => {
  const event = { req: new Request('http://localhost/api/v1/invites/x/join', { method: 'POST' }), context: { params: {} } } as never
  await expect(join(event)).rejects.toMatchObject({ statusCode: 403 })
  expect(requireUser).toHaveBeenCalledWith(event, 'session')
})
