import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import handler from './health.get'

vi.mock('#server/database', () => ({
  useDatabase: vi.fn()
}))

const execute = vi.fn()

function createEvent() {
  const req = new Request('http://localhost/api/health')
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: {} } as unknown as RequestEvent
}

beforeEach(() => {
  vi.mocked(useDatabase).mockReturnValue({ execute } as never)
})

test('reports ok when the database answers', async () => {
  execute.mockResolvedValue({ rows: [] })
  const event = createEvent()

  expect(await handler(event)).toEqual({ status: 'ok' })
  expect(event.res.status).toBe(200)
})

test('reports 503 without details when the database is unreachable', async () => {
  execute.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432'))
  const event = createEvent()

  expect(await handler(event)).toEqual({ status: 'unavailable' })
  expect(event.res.status).toBe(503)
})
