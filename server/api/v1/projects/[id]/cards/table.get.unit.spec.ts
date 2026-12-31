import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { CustomFieldFilterError } from '#server/services/cards/card-filter-sql'
import { listTableCards, TableCursorError } from '#server/services/cards/list-table-cards'
import { requireUser } from '#server/utils/require-user'
import handler from './table.get'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/cards/list-table-cards', async importOriginal => ({ ...await importOriginal<object>(), listTableCards: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const database = {}

function createEvent(query = '', id = projectId) {
  const req = new Request(`http://localhost/api/v1/projects/${id}/cards/table${query}`)

  return {
    req,
    url: new URL(req.url),
    res: { status: 200, headers: new Headers() },
    context: { params: { id } }
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue({ id: 'user-id', readablePrefixes: ['CF'] } as never)
})

test('passes the sort, page and filters on and returns the rows with the next cursor', async () => {
  const now = new Date('2026-12-30T10:00:00.000Z')
  vi.mocked(listTableCards).mockResolvedValue({
    nextCursor: 'next',
    matching: 1,
    total: 2,
    items: [{
      id: '4c7a097e-7539-4c7d-a216-8a63bca91432', projectId, type: 'issue', number: 1, key: 'CF-1', title: 'Row', rank: 1,
      backlogSection: 'ready', status: 'todo', statusId: '0f6d1c2e-0000-4000-8000-000000000001', statusName: 'To Do',
      estimate: null, dueDate: null, priority: null, issueKind: null, epic: null, labels: [], assignees: [], customFields: [],
      blockers: [{ key: 'CF-3', active: true }, { key: 'XX-1', active: true }], createdAt: now, updatedAt: now
    }] as never
  })

  await expect(handler(createEvent('?sort=title&direction=desc&limit=10&cursor=abc&assignee=me'))).resolves.toMatchObject({
    nextCursor: 'next', matching: 1, total: 2, items: [{ key: 'CF-1', blockers: [{ key: 'CF-3', active: true }], createdAt: now.toISOString() }]
  })
  expect(listTableCards).toHaveBeenCalledWith(database, projectId, 'user-id', {
    label: [], epic: [], assignee: ['me'], cardType: [], status: [], field: [], kind: [], section: [], sort: 'title', direction: 'desc', limit: 10, cursor: 'abc'
  })
})

test.each(['?sort=rank', '?direction=up', '?limit=0', '?limit=101', '?archived=true'])('rejects the query %s', async (query) => {
  await expect(handler(createEvent(query))).rejects.toMatchObject({ statusCode: 400 })
  expect(listTableCards).not.toHaveBeenCalled()
})

test.each([new CustomFieldFilterError('Hours: Invalid is filter'), new TableCursorError()])('answers 400 for $name', async (error) => {
  vi.mocked(listTableCards).mockRejectedValue(error)

  await expect(handler(createEvent())).rejects.toMatchObject({ statusCode: 400 })
})

test('returns not found for an invalid or unreadable project', async () => {
  await expect(handler(createEvent('', 'not-a-project-id'))).rejects.toMatchObject({ statusCode: 404 })
  expect(listTableCards).not.toHaveBeenCalled()
  await expect(handler(createEvent())).rejects.toMatchObject({ statusCode: 404 })
})
