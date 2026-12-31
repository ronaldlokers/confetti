import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { CustomFieldFilterError } from '#server/services/cards/card-filter-sql'
import { listBacklogCards } from '#server/services/cards/list-backlog-cards'
import { requireUser } from '#server/utils/require-user'
import handler from './index.get'

vi.mock('#server/database', () => ({
  useDatabase: vi.fn()
}))

vi.mock('#server/services/cards/list-backlog-cards', () => ({
  listBacklogCards: vi.fn()
}))

vi.mock('#server/utils/require-user', () => ({
  requireUser: vi.fn()
}))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const cardId = '4c7a097e-7539-4c7d-a216-8a63bca91432'
const labelId = 'b3f1c1de-2f7e-4f43-9d0a-1d2f3e4a5b6c'
const otherLabelId = '0d6c3c55-6a0e-4d4c-8c1b-3f2b9a7e1c42'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(id = projectId, query = '') {
  const req = new Request(`http://localhost/api/v1/projects/${id}/cards${query}`)

  return {
    req,
    url: new URL(req.url),
    res: {
      status: 200,
      headers: new Headers()
    },
    context: { params: { id } }
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('lists compact backlog cards for an owned project', async () => {
  const createdAt = new Date('2026-12-06T10:00:00.000Z')
  const updatedAt = new Date('2026-12-06T11:00:00.000Z')

  vi.mocked(listBacklogCards).mockResolvedValue([{
    id: cardId,
    projectId,
    type: 'issue',
    blockers: [{ key: 'CF-3', active: true }],
    estimate: 5,
    dueDate: '2028-02-29',
    priority: 'high',
    issueKind: 'bug',
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' }, typeId: '0f6d1c2e-0000-4000-8000-000000000002',
    parentCardId: null,
    hasSubtasks: true,
    epicId: null,
    archivedAt: null,
    epic: { key: 'CF-2', title: 'Board workflow' },
    labels: [{ id: labelId, name: 'api', color: 'orange', archived: false }],
    assignees: [{ id: 'user-1', name: 'Ada', image: null, agent: false }],
    number: 1,
    key: 'CF-1',
    rank: 1,
    title: 'Query the backlog',
    description: 'Not returned in the list response',
    backlogSection: 'ready',
    status: 'in_progress',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'In Progress',
    createdAt,
    updatedAt
  }])

  await expect(handler(createEvent())).resolves.toEqual([{
    id: cardId,
    key: 'CF-1',
    type: 'issue',
    blockers: [{ key: 'CF-3', active: true }],
    estimate: 5,
    dueDate: '2028-02-29',
    priority: 'high',
    issueKind: 'bug',
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' },
    parentCardId: null,
    parentCardKey: null,
    hasSubtasks: true,
    epic: { key: 'CF-2', title: 'Board workflow' },
    labels: [{ id: labelId, name: 'api', color: 'orange', archived: false }],
    assignees: [{ id: 'user-1', name: 'Ada', image: null, agent: false }],
    rank: 1,
    title: 'Query the backlog',
    backlogSection: 'ready',
    status: 'in_progress',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'In Progress',
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    archivedAt: null
  }])
  expect(listBacklogCards).toHaveBeenCalledWith(database, projectId, authenticatedUser.id, { label: [], epic: [], status: [], assignee: [], field: [], archived: false })
})

test('returns an empty list for an owned project without unfinished cards', async () => {
  vi.mocked(listBacklogCards).mockResolvedValue([])

  await expect(handler(createEvent())).resolves.toEqual([])
})

test.each(['not-a-project-id', projectId])(
  'returns not found without exposing project access for %s',
  async (id) => {
    await expect(handler(createEvent(id))).rejects.toMatchObject({ statusCode: 404 })

    if (id === projectId) {
      expect(listBacklogCards).toHaveBeenCalledWith(database, projectId, authenticatedUser.id, { label: [], epic: [], status: [], assignee: [], field: [], archived: false })
    } else {
      expect(listBacklogCards).not.toHaveBeenCalled()
    }
  }
)

test('passes one or several labels, epics, statuses and assignees, and the archived switch, on to the service', async () => {
  vi.mocked(listBacklogCards).mockResolvedValue([])

  await handler(createEvent(projectId, `?label=${labelId}`))
  expect(listBacklogCards).toHaveBeenLastCalledWith(database, projectId, authenticatedUser.id, { label: [labelId], epic: [], status: [], assignee: [], field: [], archived: false })
  await handler(createEvent(projectId, `?label=${labelId}&label=${otherLabelId}&epic=CF-12&status=todo&status=in_progress&assignee=me&assignee=unassigned`))
  expect(listBacklogCards).toHaveBeenLastCalledWith(database, projectId, authenticatedUser.id, {
    label: [labelId, otherLabelId], epic: ['CF-12'], status: ['todo', 'in_progress'], assignee: ['me', 'unassigned'], field: [], archived: false
  })
  await handler(createEvent(projectId, '?archived=true'))
  expect(listBacklogCards).toHaveBeenLastCalledWith(database, projectId, authenticatedUser.id, { label: [], epic: [], status: [], assignee: [], field: [], archived: true })
})

test.each(['?label=not-a-uuid', '?epic=12', '?status=open', '?sort=title'])('rejects the query %s', async (query) => {
  await expect(handler(createEvent(projectId, query))).rejects.toMatchObject({ statusCode: 400 })
  expect(listBacklogCards).not.toHaveBeenCalled()
})

test('rejects anonymous requests before listing cards', async () => {
  const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 })

  vi.mocked(requireUser).mockRejectedValue(unauthorized)

  await expect(handler(createEvent())).rejects.toBe(unauthorized)
  expect(listBacklogCards).not.toHaveBeenCalled()
})

test('answers 400 when a custom field filter does not fit its field', async () => {
  vi.mocked(listBacklogCards).mockRejectedValue(new CustomFieldFilterError('Hours: Invalid is filter'))

  await expect(handler(createEvent())).rejects.toMatchObject({ statusCode: 400 })
})
