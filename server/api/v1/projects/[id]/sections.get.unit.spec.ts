import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { boardSettingsOf, listDeletedSections, listSections } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './sections.get'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/sections', () => ({ listSections: vi.fn(), listDeletedSections: vi.fn(), boardSettingsOf: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}
const authenticatedUser = { id: 'user-id' }
const items = [
  { key: 'ready', name: 'Ready', position: 0, type: 'list' as const, sprintState: null, startDate: null, endDate: null },
  { key: 'refined', name: 'Refined', position: 1, type: 'list' as const, sprintState: null, startDate: null, endDate: null },
  { key: 'inbox', name: 'Inbox', position: 2, type: 'list' as const, sprintState: null, startDate: null, endDate: null }
]

function createEvent(id = projectId) {
  return {
    req: new Request(`http://localhost/api/v1/projects/${id}/sections`),
    url: new URL(`http://localhost/api/v1/projects/${id}/sections`),
    res: { status: 200, headers: new Headers() },
    context: { params: { id } }
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('lists the sections of an owned project in order', async () => {
  vi.mocked(listSections).mockResolvedValue(items)
  vi.mocked(listDeletedSections).mockResolvedValue([{ key: 'old', name: 'Old sprint' }])
  vi.mocked(boardSettingsOf).mockResolvedValue({ key: 'ready', mode: 'kanban' })

  await expect(handler(createEvent())).resolves.toEqual({ items, deleted: [{ key: 'old', name: 'Old sprint' }], boardSectionKey: 'ready', mode: 'kanban' })
  expect(listSections).toHaveBeenCalledWith(database, projectId, authenticatedUser.id)
})

test('answers 404 for a project of someone else, and for an id that is not a uuid', async () => {
  vi.mocked(listSections).mockResolvedValue(undefined)
  await expect(handler(createEvent())).rejects.toMatchObject({ statusCode: 404 })
  await expect(handler(createEvent('missing-project'))).rejects.toMatchObject({ statusCode: 404 })
  expect(listSections).toHaveBeenCalledTimes(1)
})
