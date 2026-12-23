import { beforeEach, expect, test, vi } from 'vitest'

import { requireUser } from '#server/utils/require-user'
import list from './index.get'
import create from './index.post'
import revoke from './[inviteId].delete'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(requireUser).mockRejectedValue(Object.assign(new Error('Forbidden'), { statusCode: 403 }))
})

test.each([['list', list], ['create', create], ['revoke', revoke]])('%s refuses an API token', async (_name, handler) => {
  const event = { req: new Request('http://localhost/api/v1/projects/x/invites'), context: { params: {} } } as never
  await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 })
  expect(requireUser).toHaveBeenCalledWith(event, 'session')
})
