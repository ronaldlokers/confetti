import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { CustomFieldFilterError } from '#server/services/cards/card-filter-sql'
import { listBoardCards } from '#server/services/cards/list-board-cards'
import { requireUser } from '#server/utils/require-user'
import handler from './index.get'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/cards/list-board-cards', () => ({ listBoardCards: vi.fn() }))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const cardId = '4c7a097e-7539-4c7d-a216-8a63bca91432'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(id = projectId, query = '') {
  const req = new Request(`http://localhost/api/v1/projects/${id}/board/cards${query}`)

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
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('lists ready board cards, including completed cards', async () => {
  const createdAt = new Date('2026-12-06T10:00:00.000Z')
  const updatedAt = new Date('2026-12-06T11:00:00.000Z')

  vi.mocked(listBoardCards).mockResolvedValue([{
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
    number: 1,
    epicId: null,
    archivedAt: null,
    epic: { key: 'CF-2', title: 'Board workflow' },
    labels: [{ id: 'b3f1c1de-2f7e-4f43-9d0a-1d2f3e4a5b6c', name: 'bug', color: 'red', archived: true }],
    assignees: [{ id: 'user-1', name: 'Ada', image: null, agent: false }],
    customFields: [{ id: '5a1f0c2e-0000-4000-8000-000000000009', name: 'Stage', type: 'single_select', currency: null, rangeOf: null, value: 'Interview' }],
    key: 'CF-1',
    rank: 1,
    title: 'Board card',
    description: 'Not returned in the list response',
    backlogSection: 'ready',
    status: 'done',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'Done',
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
    epic: { key: 'CF-2', title: 'Board workflow' },
    labels: [{ id: 'b3f1c1de-2f7e-4f43-9d0a-1d2f3e4a5b6c', name: 'bug', color: 'red', archived: true }],
    assignees: [{ id: 'user-1', name: 'Ada', image: null, agent: false }],
    customFields: [{ id: '5a1f0c2e-0000-4000-8000-000000000009', name: 'Stage', type: 'single_select', currency: null, rangeOf: null, value: 'Interview' }],
    rank: 1,
    title: 'Board card',
    backlogSection: 'ready',
    status: 'done',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'Done',
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString()
  }])
  expect(listBoardCards).toHaveBeenCalledWith(database, projectId, authenticatedUser.id, 'recent', undefined, { label: [], epic: [], assignee: [], field: [], done: 'recent' })
})

test('passes done=all on to the service', async () => {
  vi.mocked(listBoardCards).mockResolvedValue([])

  await expect(handler(createEvent(projectId, '?done=all'))).resolves.toEqual([])
  expect(listBoardCards).toHaveBeenCalledWith(database, projectId, authenticatedUser.id, 'all', undefined, { label: [], epic: [], assignee: [], field: [], done: 'all' })
})

test('passes the labels, epics and assignees on to the service, with done', async () => {
  vi.mocked(listBoardCards).mockResolvedValue([])
  const labelId = 'b3f1c1de-2f7e-4f43-9d0a-1d2f3e4a5b6c'
  const otherLabelId = '0d6c3c55-6a0e-4d4c-8c1b-3f2b9a7e1c42'

  await handler(createEvent(projectId, `?done=all&label=${labelId}&label=${otherLabelId}&epic=CF-12&assignee=me`))
  expect(listBoardCards).toHaveBeenCalledWith(database, projectId, authenticatedUser.id, 'all', undefined, {
    label: [labelId, otherLabelId], epic: ['CF-12'], assignee: ['me'], field: [], done: 'all'
  })
})

test.each(['?label=bug', '?status=todo'])('rejects the query %s: a label that is not an id, or a status', async (query) => {
  await expect(handler(createEvent(projectId, query))).rejects.toMatchObject({ statusCode: 400 })
  expect(listBoardCards).not.toHaveBeenCalled()
})

test('rejects an unknown done value', async () => {
  await expect(handler(createEvent(projectId, '?done=old'))).rejects.toMatchObject({ statusCode: 400 })
  expect(listBoardCards).not.toHaveBeenCalled()
})

test('returns not found for an invalid project id', async () => {
  await expect(handler(createEvent('not-a-project-id'))).rejects.toMatchObject({ statusCode: 404 })
  expect(listBoardCards).not.toHaveBeenCalled()
})

test('rejects anonymous requests before listing board cards', async () => {
  const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 })
  vi.mocked(requireUser).mockRejectedValue(unauthorized)

  await expect(handler(createEvent())).rejects.toBe(unauthorized)
  expect(listBoardCards).not.toHaveBeenCalled()
})

test('answers 400 when a custom field filter does not fit its field', async () => {
  vi.mocked(listBoardCards).mockRejectedValue(new CustomFieldFilterError('Hours: Invalid is filter'))

  await expect(handler(createEvent())).rejects.toMatchObject({ statusCode: 400 })
})
