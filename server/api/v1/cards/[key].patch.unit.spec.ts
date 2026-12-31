import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { listCardAssignees, NotAssignableError } from '#server/services/cards/card-assignees'
import { CustomFieldValueError } from '#server/services/cards/card-custom-fields'
import { CardNotFoundError, EpicStatusUpdateError, InvalidCustomFieldsError, updateCard } from '#server/services/cards/update-card'
import { requireUser } from '#server/utils/require-user'
import handler from './[key].patch'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/cards/card-assignees', () => ({
  listCardAssignees: vi.fn(),
  NotAssignableError: class NotAssignableError extends Error {}
}))
vi.mock('#server/services/cards/update-card', () => ({
  updateCard: vi.fn(),
  CardNotFoundError: class CardNotFoundError extends Error {},
  EpicStatusUpdateError: class EpicStatusUpdateError extends Error {},
  InvalidEstimateError: class InvalidEstimateError extends Error {},
  InvalidIssueKindError: class InvalidIssueKindError extends Error {},
  InvalidPriorityError: class InvalidPriorityError extends Error {},
  InvalidCustomFieldsError: class InvalidCustomFieldsError extends Error {}
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const database = {}
const authenticatedUser = { id: 'user-id' }
const cardId = '4c7a097e-7539-4c7d-a216-8a63bca91432'

function createEvent(body: unknown, key = 'CF-1') {
  const req = new Request(`http://localhost/api/v1/cards/${key}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })

  return {
    req,
    url: new URL(req.url),
    res: { status: 200, headers: new Headers() },
    context: { params: { key } }
  } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
  vi.mocked(listCardAssignees).mockResolvedValue(new Map())
})

test('preserves the epic type when updating a card', async () => {
  const createdAt = new Date('2026-12-04T10:00:00.000Z')
  const updatedAt = new Date('2026-12-06T10:00:00.000Z')
  vi.mocked(updateCard).mockResolvedValue({
    id: cardId,
    projectId: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319',
    type: 'epic',
    estimate: null,
    dueDate: null,
    priority: null,
    issueKind: null,
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' }, typeId: '0f6d1c2e-0000-4000-8000-000000000002',
    parentCardId: null,
    epicId: null,
    archivedAt: null,
    number: 1,
    rank: 2,
    key: 'CF-1',
    title: 'Updated title',
    description: 'Updated description',
    backlogSection: 'ready',
    status: 'todo',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'To Do',
    createdAt,
    updatedAt
  })

  await expect(handler(createEvent({
    title: 'Updated title',
    description: 'Updated description'
  }))).resolves.toMatchObject({
    key: 'CF-1',
    type: 'epic',
    title: 'Updated title',
    description: 'Updated description',
    status: 'todo',
    statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'To Do'
  })
  expect(updateCard).toHaveBeenCalledWith(database, authenticatedUser.id, 'CF-1', {
    title: 'Updated title',
    description: 'Updated description'
  })
})

test.each([
  { key: 'invalid', body: { status: 'in_progress' }, statusCode: 404 },
  { key: 'CF-1', body: { status: '' }, statusCode: 400 },
  ...[0, -1, 1.5, '5', 2_147_483_648].map(estimate => ({ key: 'CF-1', body: { estimate }, statusCode: 400 })),
  { key: 'CF-1', body: { dueDate: '2027-02-29' }, statusCode: 400 },
  { key: 'CF-1', body: { dueDate: '2027-02-28T00:00:00Z' }, statusCode: 400 },
  { key: 'CF-1', body: { priority: 'critical' }, statusCode: 400 },
  { key: 'CF-1', body: { issueKind: 'task' }, statusCode: 400 },
  { key: 'CF-1', body: {}, statusCode: 400 },
  { key: 'CF-1', body: { customFields: { 'not-a-uuid': 'x' } }, statusCode: 400 },
  { key: 'CF-1', body: { customFields: { [cardId]: ['x'] } }, statusCode: 400 }
])('rejects invalid update requests', async ({ key, body, statusCode }) => {
  await expect(handler(createEvent(body, key))).rejects.toMatchObject({ statusCode })
  expect(updateCard).not.toHaveBeenCalled()
})

test('returns not found for a missing or foreign card', async () => {
  vi.mocked(updateCard).mockRejectedValue(new CardNotFoundError())

  await expect(handler(createEvent({ status: 'done' }))).rejects.toMatchObject({ statusCode: 404 })
})

test('rejects direct epic status updates', async () => {
  vi.mocked(updateCard).mockRejectedValue(new EpicStatusUpdateError())

  await expect(handler(createEvent({ status: 'done' }))).rejects.toMatchObject({ statusCode: 422 })
})

test.each([
  new CustomFieldValueError('Offer: EUR amounts take at most 2 decimals'),
  new InvalidCustomFieldsError()
])('rejects custom field values the card cannot take', async (error) => {
  vi.mocked(updateCard).mockRejectedValue(error)

  await expect(handler(createEvent({ customFields: { [cardId]: '10.555' } }))).rejects.toMatchObject({ statusCode: 422 })
  expect(updateCard).toHaveBeenCalledWith(database, authenticatedUser.id, 'CF-1', { customFields: { [cardId]: '10.555' } })
})

test('passes assigneeIds on, returns the card\'s assignees, and refuses people who cannot be assigned', async () => {
  const person = { id: 'user-1', name: 'Ada', image: null, agent: false }
  vi.mocked(updateCard).mockResolvedValue({
    id: cardId, projectId: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319', type: 'issue', estimate: null, dueDate: null, priority: null,
    issueKind: null, parentCardId: null, epicId: null, archivedAt: null, number: 1, rank: 2, key: 'CF-1', title: 'Card',
    cardType: { id: '0f6d1c2e-0000-4000-8000-000000000002', name: 'Bug', icon: 'bug', color: 'red' }, typeId: '0f6d1c2e-0000-4000-8000-000000000002',
    description: null, backlogSection: 'ready', status: 'todo', statusId: '0f6d1c2e-0000-4000-8000-000000000001',
    statusName: 'To Do', createdAt: new Date(), updatedAt: new Date()
  })
  vi.mocked(listCardAssignees).mockResolvedValue(new Map([[cardId, [person]]]))

  await expect(handler(createEvent({ assigneeIds: ['user-1', 'user-1'] }))).resolves.toMatchObject({ assignees: [person] })
  expect(updateCard).toHaveBeenCalledWith(database, authenticatedUser.id, 'CF-1', { assigneeIds: ['user-1'] })
  expect(listCardAssignees).toHaveBeenCalledWith(database, [cardId])

  vi.mocked(updateCard).mockRejectedValue(new NotAssignableError())
  await expect(handler(createEvent({ assigneeIds: ['viewer'] }))).rejects.toMatchObject({ statusCode: 422 })
  await expect(handler(createEvent({ assigneeIds: 'user-1' }))).rejects.toMatchObject({ statusCode: 400 })
})
