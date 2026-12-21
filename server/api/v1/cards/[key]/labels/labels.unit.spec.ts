import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { ArchivedLabelError, LabelNotFoundError, setCardLabel } from '#server/services/cards/card-labels'
import { CardNotFoundError } from '#server/services/cards/update-card'
import { requireUser } from '#server/utils/require-user'
import deleteHandler from './[labelId].delete'
import putHandler from './[labelId].put'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/cards/card-labels', async importOriginal => ({
  ...await importOriginal<typeof import('#server/services/cards/card-labels')>(),
  setCardLabel: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const labelId = '6f1d0a52-7a3e-4b0e-9d43-2f5bb0e6f0a1'
const database = {}
const authenticatedUser = { id: 'user-id' }
const now = new Date('2026-12-15T12:00:00.000Z')
const detail = {
  id: '1a8c4cb2-bcaa-45e9-930b-81a46cc86319',
  key: 'CF-1',
  number: 1,
  type: 'issue',
  parentCardId: null,
  parentCardKey: null,
  epicId: null,
  title: 'Card',
  description: '',
  backlogSection: 'inbox',
  status: 'todo',
  statusId: '0f6d1c2e-0000-4000-8000-000000000001',
  statusName: 'To Do',
  rank: 1,
  createdAt: now,
  updatedAt: now,
  completedAt: null,
  createdBy: null,
  projectId: '2b8c4cb2-bcaa-45e9-930b-81a46cc86319',
  projectName: 'Confetti',
  keyPrefix: 'CF',
  tasks: [],
  issues: [],
  epic: null,
  labels: [{ id: labelId, name: 'Bug', color: 'red' as const, archived: false }]
}

function createEvent(method: string, label = labelId) {
  const req = new Request(`http://localhost/api/v1/cards/CF-1/labels/${label}`, { method })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params: { key: 'CF-1', labelId: label } } } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('PUT adds and DELETE removes the label, answering the card with its labels', async () => {
  vi.mocked(setCardLabel).mockResolvedValue(detail as never)

  await expect(putHandler(createEvent('PUT'))).resolves.toMatchObject({ key: 'CF-1', labels: detail.labels })
  await deleteHandler(createEvent('DELETE'))

  expect(vi.mocked(setCardLabel).mock.calls).toEqual([
    [database, authenticatedUser.id, 'CF-1', labelId, true],
    [database, authenticatedUser.id, 'CF-1', labelId, false]
  ])
})

test('answers 404 for a missing card or label and 422 for an archived label', async () => {
  vi.mocked(setCardLabel).mockRejectedValueOnce(new CardNotFoundError())
  await expect(putHandler(createEvent('PUT'))).rejects.toMatchObject({ statusCode: 404 })
  vi.mocked(setCardLabel).mockRejectedValueOnce(new LabelNotFoundError())
  await expect(deleteHandler(createEvent('DELETE'))).rejects.toMatchObject({ statusCode: 404 })
  vi.mocked(setCardLabel).mockRejectedValueOnce(new ArchivedLabelError())
  await expect(putHandler(createEvent('PUT'))).rejects.toMatchObject({ statusCode: 422 })
  await expect(putHandler(createEvent('PUT', 'nope'))).rejects.toMatchObject({ statusCode: 404 })
})
