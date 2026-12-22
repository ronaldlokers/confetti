import { beforeEach, expect, test, vi } from 'vitest'

import { requireUser } from '#server/utils/require-user'
import people from '../people.get'
import add from './index.post'
import remove from './[userId].delete'
import update from './[userId].patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(requireUser).mockRejectedValue(Object.assign(new Error('Forbidden'), { statusCode: 403 }))
})

test.each([['search', people], ['add', add], ['role change', update], ['remove', remove]])('%s refuses an API token', async (_name, handler) => {
  const event = { req: new Request('http://localhost/api/v1/projects/x/members'), context: { params: {} } } as never
  await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 })
  expect(requireUser).toHaveBeenCalledWith(event, 'session')
})
