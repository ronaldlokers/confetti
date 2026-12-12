import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { getProjectOverview } from '#server/services/projects/get-project-overview'
import { requireUser } from '#server/utils/require-user'
import handler from './overview.get'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/get-project-overview', () => ({ getProjectOverview: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }
const overview = {
  throughput: Array.from({ length: 8 }, (_, index) => ({ weekStart: `2026-10-${String(19 + index).padStart(2, '0')}`, done: index })),
  recentlyDone: [],
  inProgressSince: { 'CF-1': '2026-12-03T10:00:00.000Z' }
}

function createEvent(id = projectId, query = '') {
  return {
    req: new Request(`http://localhost/api/v1/projects/${id}/overview${query}`),
    url: new URL(`http://localhost/api/v1/projects/${id}/overview${query}`),
    res: { status: 200, headers: new Headers() },
    context: { params: { id } }
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('returns the overview of an owned project in the requested zone', async () => {
  vi.mocked(getProjectOverview).mockResolvedValue(overview)

  await expect(handler(createEvent(projectId, '?tz=Europe%2FAmsterdam'))).resolves.toEqual(overview)
  expect(getProjectOverview).toHaveBeenCalledWith(database, projectId, authenticatedUser.id, 'Europe/Amsterdam')
})

test('answers 404 for a project of someone else, and for an id that is not a uuid', async () => {
  vi.mocked(getProjectOverview).mockResolvedValue(undefined)
  await expect(handler(createEvent())).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent('missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(getProjectOverview).toHaveBeenCalledTimes(1)
})
