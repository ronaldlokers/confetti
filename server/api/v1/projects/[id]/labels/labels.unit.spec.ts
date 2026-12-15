import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { createLabel, LabelNameConflictError, listLabels, updateLabel } from '#server/services/projects/labels'
import { requireUser } from '#server/utils/require-user'
import patchHandler from './[labelId].patch'
import getHandler from './index.get'
import postHandler from './index.post'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/labels', async importOriginal => ({
  ...await importOriginal<typeof import('#server/services/projects/labels')>(),
  createLabel: vi.fn(),
  listLabels: vi.fn(),
  updateLabel: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const labelId = '6f1d0a52-7a3e-4b0e-9d43-2f5bb0e6f0a1'
const database = {}
const authenticatedUser = { id: 'user-id' }
const bug = { id: labelId, name: 'Bug', color: 'red' as const, archived: false, cardCount: 3 }

function createEvent(method: string, { body, query = '', id = projectId, label }: { body?: unknown, query?: string, id?: string, label?: string } = {}) {
  const path = `http://localhost/api/v1/projects/${id}/labels${label ? `/${label}` : ''}${query}`
  const req = new Request(path, body === undefined
    ? { method }
    : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params: { id, ...(label ? { labelId: label } : {}) } } } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('lists active labels, and archived ones too only for archived=true', async () => {
  vi.mocked(listLabels).mockResolvedValue([bug])

  await expect(getHandler(createEvent('GET'))).resolves.toEqual({ items: [bug] })
  await getHandler(createEvent('GET', { query: '?archived=true' }))

  expect(vi.mocked(listLabels).mock.calls).toEqual([
    [database, projectId, authenticatedUser.id, false],
    [database, projectId, authenticatedUser.id, true]
  ])
  await expect(getHandler(createEvent('GET', { query: '?archived=yes' }))).rejects.toMatchObject({ statusCode: 400 })
})

test('answers 404 when listing someone else\'s project or a project id that is not a uuid', async () => {
  vi.mocked(listLabels).mockResolvedValue(undefined)
  await expect(getHandler(createEvent('GET'))).rejects.toMatchObject({ statusCode: 404 })
  await expect(getHandler(createEvent('GET', { id: 'nope' }))).rejects.toMatchObject({ statusCode: 404 })
})

test('creates a label with a trimmed name and answers 201', async () => {
  vi.mocked(createLabel).mockResolvedValue(bug)
  const event = createEvent('POST', { body: { name: ' Bug ', color: 'red' } })

  await expect(postHandler(event)).resolves.toEqual(bug)
  expect(event.res.status).toBe(201)
  expect(createLabel).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, { name: 'Bug', color: 'red' })
})

test('answers 400 for a blank or 51 character name, a colour outside the palette and unknown fields', async () => {
  for (const body of [{ name: '  ' }, { name: 'a'.repeat(51) }, { name: 'Bug', color: '#ff0000' }, { name: 'Bug', color: 'violet' }, { name: 'Bug', css: 'red' }]) {
    await expect(postHandler(createEvent('POST', { body }))).rejects.toMatchObject({ statusCode: 400 })
  }
  expect(createLabel).not.toHaveBeenCalled()
})

test('answers 409 with a specific message for a name the project already has', async () => {
  vi.mocked(createLabel).mockRejectedValue(new LabelNameConflictError())
  vi.mocked(updateLabel).mockRejectedValue(new LabelNameConflictError())
  const conflict = { statusCode: 409, data: { error: { code: 'conflict', message: 'A label with this name already exists' } } }

  await expect(postHandler(createEvent('POST', { body: { name: 'Bug' } }))).rejects.toMatchObject(conflict)
  await expect(patchHandler(createEvent('PATCH', { body: { name: 'Bug' }, label: labelId }))).rejects.toMatchObject(conflict)
})

test('passes rename, recolour and archive to the service', async () => {
  vi.mocked(updateLabel).mockResolvedValue({ ...bug, archived: true })

  await expect(patchHandler(createEvent('PATCH', { body: { name: ' Defect ', color: 'teal', archived: true }, label: labelId })))
    .resolves.toMatchObject({ archived: true })
  expect(updateLabel).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, labelId, { name: 'Defect', color: 'teal', archived: true })
})

test('answers 400 for an empty patch and 404 for an unknown label or a label id that is not a uuid', async () => {
  await expect(patchHandler(createEvent('PATCH', { body: {}, label: labelId }))).rejects.toMatchObject({ statusCode: 400 })

  vi.mocked(updateLabel).mockResolvedValue(undefined)
  await expect(patchHandler(createEvent('PATCH', { body: { archived: false }, label: labelId }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(patchHandler(createEvent('PATCH', { body: { archived: false }, label: 'nope' }))).rejects.toMatchObject({ statusCode: 404 })
  expect(updateLabel).toHaveBeenCalledTimes(1)
})
