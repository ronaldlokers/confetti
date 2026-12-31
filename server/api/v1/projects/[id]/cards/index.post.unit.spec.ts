import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import {
  CardProjectNotFoundError,
  createCard
} from '#server/services/cards/create-card'
import { listCardAssignees, NotAssignableError } from '#server/services/cards/card-assignees'
import { ArchivedLabelError, LabelNotFoundError } from '#server/services/cards/card-labels'
import { StatusNotFoundError } from '#server/services/cards/card-status'
import { CardEpicValidationError } from '#server/services/cards/update-card-epic'
import { SectionNotFoundError } from '#server/services/projects/sections'
import { requireUser } from '#server/utils/require-user'
import handler from './index.post'

vi.mock('#server/database', () => ({
  useDatabase: vi.fn()
}))

vi.mock('#server/services/cards/create-card', () => ({
  createCard: vi.fn(),
  CardProjectNotFoundError: class CardProjectNotFoundError extends Error {}
}))

vi.mock('#server/services/cards/card-assignees', () => ({
  listCardAssignees: vi.fn(),
  NotAssignableError: class NotAssignableError extends Error {}
}))

vi.mock('#server/utils/require-user', () => ({
  requireUser: vi.fn()
}))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const cardId = '4c7a097e-7539-4c7d-a216-8a63bca91432'
const database = {}
const authenticatedUser = { id: 'user-id' }

function createEvent(body: unknown, id = projectId) {
  const req = new Request(`http://localhost/api/v1/projects/${id}/cards`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })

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
  vi.mocked(listCardAssignees).mockResolvedValue(new Map())
})

test('creates a card in an owned project', async () => {
  const createdAt = new Date('2026-12-04T10:00:00.000Z')
  const updatedAt = new Date('2026-12-04T10:00:01.000Z')

  vi.mocked(createCard).mockResolvedValue({
    id: cardId,
    projectId,
    type: 'issue',
    estimate: 5,
    dueDate: '2028-02-29',
    priority: 'high',
    issueKind: 'bug',
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' }, typeId: '0f6d1c2e-0000-4000-8000-000000000002',
    parentCardId: null,
    number: 1,
    epicId: null,
    archivedAt: null,
    rank: 1,
    key: 'CF-1',
    title: 'Create a card',
    description: null,
    backlogSection: 'inbox',
    status: 'todo',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'To Do',
    createdAt,
    updatedAt,
    labels: []
  })

  const event = createEvent({ title: ' Create a card ', estimate: 5, dueDate: '2028-02-29', priority: 'high', issueKind: 'bug' })

  await expect(handler(event)).resolves.toEqual({
    id: cardId,
    key: 'CF-1',
    type: 'issue',
    estimate: 5,
    dueDate: '2028-02-29',
    priority: 'high',
    issueKind: 'bug',
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' },
    parentCardId: null,
    parentCardKey: null,
    title: 'Create a card',
    description: null,
    backlogSection: 'inbox',
    status: 'todo',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'To Do',
    rank: 1,
    assignees: [],
    labels: [],
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString()
  })
  expect(event.res.status).toBe(201)
  expect(createCard).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, {
    estimate: 5,
    dueDate: '2028-02-29',
    priority: 'high',
    issueKind: 'bug',
    title: 'Create a card',
    description: null,
    backlogSection: 'inbox'
  })
})

test('creates the card with assignees and returns them, or answers 422 for someone who cannot be assigned', async () => {
  const person = { id: 'user-1', name: 'Ada', image: null, agent: false }
  vi.mocked(createCard).mockResolvedValue({
    id: cardId, projectId, type: 'issue', estimate: null, dueDate: null, priority: null, issueKind: null, parentCardId: null,
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' }, typeId: '0f6d1c2e-0000-4000-8000-000000000002',
    number: 1, epicId: null, archivedAt: null, rank: 1, key: 'CF-1', title: 'Assigned', description: null, backlogSection: 'inbox',
    status: 'todo', statusId: '0f6d1c2e-0000-4000-8000-000000000001', statusName: 'To Do', createdAt: new Date(), updatedAt: new Date(), labels: []
  })
  vi.mocked(listCardAssignees).mockResolvedValue(new Map([[cardId, [person]]]))

  await expect(handler(createEvent({ title: 'Assigned', assigneeIds: ['user-1', 'user-1'] }))).resolves.toMatchObject({ assignees: [person] })
  expect(createCard).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, expect.objectContaining({ assigneeIds: ['user-1'] }))
  expect(listCardAssignees).toHaveBeenCalledWith(database, [cardId])

  vi.mocked(createCard).mockRejectedValue(new NotAssignableError())
  await expect(handler(createEvent({ title: 'Assigned', assigneeIds: ['viewer'] }))).rejects.toMatchObject({ statusCode: 422 })
  await expect(handler(createEvent({ title: 'Assigned', assigneeIds: 'user-1' }))).rejects.toMatchObject({ statusCode: 400 })
})

test('rejects anonymous requests before reading input', async () => {
  const event = createEvent({ title: 'Create a card' })
  const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 })

  vi.mocked(requireUser).mockRejectedValue(unauthorized)

  await expect(handler(event)).rejects.toBe(unauthorized)
  expect(createCard).not.toHaveBeenCalled()
})

test.each([
  { id: 'not-a-project-id', body: { title: 'Create a card' }, statusCode: 404 },
  { id: projectId, body: { title: '' }, statusCode: 400 },
  { id: projectId, body: { title: 'Create a card', rank: 1 }, statusCode: 400 },
  { id: projectId, body: { title: 'Create a card', status: '' }, statusCode: 400 },
  { id: projectId, body: { title: 'Create a card', labelIds: ['bug'] }, statusCode: 400 }
])('rejects an invalid project or body', async ({ id, body, statusCode }) => {
  await expect(handler(createEvent(body, id))).rejects.toMatchObject({ statusCode })
  expect(createCard).not.toHaveBeenCalled()
})

test('returns not found for a missing or foreign project', async () => {
  vi.mocked(createCard).mockRejectedValue(new CardProjectNotFoundError())

  await expect(handler(createEvent({ title: 'Create a card' }))).rejects.toMatchObject({
    statusCode: 404
  })
})

test('answers 422 for a section that is not in the project', async () => {
  vi.mocked(createCard).mockRejectedValue(new SectionNotFoundError())

  await expect(handler(createEvent({ title: 'Create a card', backlogSection: 'nope' }))).rejects.toMatchObject({ statusCode: 422 })
})

test.each([new StatusNotFoundError(), new LabelNotFoundError(), new ArchivedLabelError()])('answers 422 for $name', async (error) => {
  vi.mocked(createCard).mockRejectedValue(error)

  await expect(handler(createEvent({ title: 'Create a card', status: 'Nope', labelIds: [cardId, cardId] })))
    .rejects.toMatchObject({ statusCode: 422, message: error.message })
  expect(createCard).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, expect.objectContaining({ status: 'Nope', labelIds: [cardId] }))
})

test('passes the epic key through and answers 422 for an invalid epic', async () => {
  vi.mocked(createCard).mockRejectedValue(new CardEpicValidationError('Epic not found in this project'))

  await expect(handler(createEvent({ title: 'Create a card', epicKey: 'CF-9' }))).rejects.toMatchObject({ statusCode: 422 })
  expect(createCard).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, {
    title: 'Create a card',
    description: null,
    backlogSection: 'inbox',
    epicKey: 'CF-9'
  })
})
