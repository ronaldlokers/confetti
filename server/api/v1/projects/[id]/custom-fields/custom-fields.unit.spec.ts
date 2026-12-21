import type { RequestEvent } from 'nuxt/server'
import { beforeEach, expect, test, vi } from 'vitest'

import { useDatabase } from '#server/database'
import { createCustomField, CustomFieldInputError, CustomFieldNameConflictError, listCustomFields, updateCustomField } from '#server/services/projects/custom-fields'
import { requireUser } from '#server/utils/require-user'
import patchHandler from './[fieldId].patch'
import getHandler from './index.get'
import postHandler from './index.post'

vi.mock('#server/database', () => ({ useDatabase: vi.fn() }))
vi.mock('#server/services/projects/custom-fields', async importOriginal => ({
  ...await importOriginal<typeof import('#server/services/projects/custom-fields')>(),
  createCustomField: vi.fn(),
  listCustomFields: vi.fn(),
  updateCustomField: vi.fn()
}))
vi.mock('#server/utils/require-user', () => ({ requireUser: vi.fn() }))

const projectId = '1a8c4cb2-bcaa-45e9-930b-81a46cc86319'
const fieldId = '6f1d0a52-7a3e-4b0e-9d43-2f5bb0e6f0a1'
const database = {}
const authenticatedUser = { id: 'user-id' }
const offer = { id: fieldId, name: 'Offer', type: 'currency' as const, currency: 'EUR', archived: false, options: [] }

function createEvent(method: string, { body, id = projectId, field }: { body?: unknown, id?: string, field?: string } = {}) {
  const path = `http://localhost/api/v1/projects/${id}/custom-fields${field ? `/${field}` : ''}`
  const req = new Request(path, body === undefined
    ? { method }
    : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { req, url: new URL(req.url), res: { status: 200, headers: new Headers() }, context: { params: { id, ...(field ? { fieldId: field } : {}) } } } satisfies RequestEvent
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(useDatabase).mockReturnValue(database as never)
  vi.mocked(requireUser).mockResolvedValue(authenticatedUser as never)
})

test('lists the project\'s fields, and answers 404 for someone else\'s project or a project id that is not a uuid', async () => {
  vi.mocked(listCustomFields).mockResolvedValueOnce([offer])
  await expect(getHandler(createEvent('GET'))).resolves.toEqual({ items: [offer] })
  expect(listCustomFields).toHaveBeenCalledWith(database, projectId, authenticatedUser.id)

  vi.mocked(listCustomFields).mockResolvedValue(undefined)
  await expect(getHandler(createEvent('GET'))).rejects.toMatchObject({ statusCode: 404 })
  await expect(getHandler(createEvent('GET', { id: 'nope' }))).rejects.toMatchObject({ statusCode: 404 })
})

test('creates a field with a trimmed name and answers 201', async () => {
  vi.mocked(createCustomField).mockResolvedValue(offer)
  const event = createEvent('POST', { body: { name: ' Offer ', type: 'currency', currency: 'EUR' } })

  await expect(postHandler(event)).resolves.toEqual(offer)
  expect(event.res.status).toBe(201)
  expect(createCustomField).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, { name: 'Offer', type: 'currency', currency: 'EUR' })
})

test('answers 400 for invalid bodies before reaching the service', async () => {
  const bodies = [
    { name: 'Offer', type: 'currency', currency: 'XYZ' },
    { name: 'Offer', type: 'currency' },
    { name: 'Stage', type: 'single_select', options: [] },
    { name: 'Notes', type: 'text', currency: 'EUR' },
    { name: 'Notes', type: 'colour' },
    { name: ' ', type: 'text' }
  ]
  for (const body of bodies) {
    await expect(postHandler(createEvent('POST', { body }))).rejects.toMatchObject({ statusCode: 400 })
  }
  await expect(patchHandler(createEvent('PATCH', { body: {}, field: fieldId }))).rejects.toMatchObject({ statusCode: 400 })
  await expect(patchHandler(createEvent('PATCH', { body: { type: 'text' }, field: fieldId }))).rejects.toMatchObject({ statusCode: 400 })
  expect(createCustomField).not.toHaveBeenCalled()
  expect(updateCustomField).not.toHaveBeenCalled()
})

test('answers 409 for a taken name and 400 with the service\'s message for input the field does not accept', async () => {
  vi.mocked(createCustomField).mockRejectedValueOnce(new CustomFieldNameConflictError())
  vi.mocked(updateCustomField).mockRejectedValueOnce(new CustomFieldNameConflictError())
  const conflict = { statusCode: 409, data: { error: { code: 'conflict', message: 'A custom field with this name already exists' } } }
  await expect(postHandler(createEvent('POST', { body: { name: 'Offer', type: 'text' } }))).rejects.toMatchObject(conflict)
  await expect(patchHandler(createEvent('PATCH', { body: { name: 'Offer' }, field: fieldId }))).rejects.toMatchObject(conflict)

  vi.mocked(createCustomField).mockRejectedValueOnce(new CustomFieldInputError('A project can have at most 50 custom fields'))
  vi.mocked(updateCustomField).mockRejectedValueOnce(new CustomFieldInputError('Only currency fields have a currency'))
  await expect(postHandler(createEvent('POST', { body: { name: 'Offer', type: 'text' } })))
    .rejects.toMatchObject({ statusCode: 400, data: { error: { message: 'A project can have at most 50 custom fields' } } })
  await expect(patchHandler(createEvent('PATCH', { body: { currency: 'EUR' }, field: fieldId })))
    .rejects.toMatchObject({ statusCode: 400, data: { error: { message: 'Only currency fields have a currency' } } })
})

test('passes rename, currency and options to the service, and answers 404 for an unknown field', async () => {
  vi.mocked(updateCustomField).mockResolvedValueOnce({ ...offer, name: 'Salary' })
  const body = { name: ' Salary ', currency: 'USD', options: [{ id: fieldId, name: 'A' }, { name: 'B' }] }

  await expect(patchHandler(createEvent('PATCH', { body, field: fieldId }))).resolves.toMatchObject({ name: 'Salary' })
  expect(updateCustomField).toHaveBeenCalledWith(database, authenticatedUser.id, projectId, fieldId, { ...body, name: 'Salary' })

  vi.mocked(updateCustomField).mockResolvedValue(undefined)
  await expect(patchHandler(createEvent('PATCH', { body: { name: 'X' }, field: fieldId }))).rejects.toMatchObject({ statusCode: 404 })
  await expect(patchHandler(createEvent('PATCH', { body: { name: 'X' }, field: 'nope' }))).rejects.toMatchObject({ statusCode: 404 })
  expect(updateCustomField).toHaveBeenCalledTimes(2)
})
