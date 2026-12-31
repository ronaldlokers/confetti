import { readdirSync } from 'node:fs'

import { Validator } from '@seriousme/openapi-schema-validator'
import { expect, test } from 'vitest'

import { accessRules } from '~~/test/access-rules'
import { openApiDocument, route } from './document'
import { operations } from './operations'

// Handlers the document leaves out on purpose, with the reason. Document any other handler in operations.ts.
const deliberatelyNotDocumented = {
  'auth/[...all].ts': 'better-auth owns these routes',
  'sign-in-options.get.ts': 'internal to the login page',
  'default-themes.get.ts': 'internal to the web UI',
  'oauth/consent.get.ts': 'internal to the consent page',
  'oauth/consent.post.ts': 'internal to the consent page',
  'oauth/apps/index.get.ts': 'browser session only, for the account page',
  'oauth/apps/[id].delete.ts': 'browser session only, for the account page',
  'push/index.get.ts': 'browser session only, for the account page',
  'push/index.post.ts': 'browser session only, for the account page',
  'push/subscriptions/[id].delete.ts': 'browser session only, for the account page',
  'connectors/[connector]/webhook.post.ts': 'called by the connected service',
  'connectors/[connector]/callback.get.ts': 'called by the connected service',
  'v1/connectors.get.ts': 'internal to connector pages',
  'v1/admin/connectors/[connector]/index.get.ts': 'internal to connector pages',
  'v1/admin/connectors/[connector]/actions/[action].post.ts': 'internal to connector pages',
  'v1/projects/[id]/connectors/[connector]/index.get.ts': 'internal to connector pages',
  'v1/projects/[id]/connectors/[connector]/actions/[action].post.ts': 'internal to connector pages'
}

const document = openApiDocument('1.2.3')

test('every API handler is in the document or deliberately not documented, and never both', () => {
  const handlers = readdirSync('server/api', { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
  expect([...Object.keys(operations), ...Object.keys(deliberatelyNotDocumented)].sort()).toEqual(handlers.sort())
})

test('the document passes the OpenAPI 3.1 schema, and every reference resolves', async () => {
  const validator = new Validator()
  expect(await validator.validate(structuredClone(document))).toEqual({ valid: true })
  expect(validator.version).toBe('3.1')
})

test('the document asks for the credentials the access rules ask for', () => {
  for (const [file, { access }] of Object.entries(operations)) {
    const rule = accessRules[file]!
    expect(access ?? 'project', file).toBe(rule.access)
    const { method, path } = route(file)
    const sessionOnly = rule.access === 'account' ? !rule.token : rule.access === 'project' && rule.session === true
    const token = { token: [method === 'get' ? 'read' : 'write'] }
    expect(document.paths[path][method].security, file).toEqual(rule.access === 'public' ? [] : sessionOnly ? [{ session: [] }] : [token, { session: [] }])
    if (sessionOnly) expect(document.paths[path][method].responses, file).toHaveProperty('403')
  }
  expect(document.paths['/api/v1/cards/{key}'].get.security).toEqual([{ token: ['read'] }, { session: [] }])
  expect(document.paths['/api/v1/cards/{key}'].patch.security).toEqual([{ token: ['write'] }, { session: [] }])
  expect(document.paths['/api/v1/tokens'].get.security).toEqual([{ session: [] }])
  expect(document.paths['/api/v1/openapi.json'].get.security).toEqual([])
})

test('operation ids are unique', () => {
  const ids = Object.values(operations).map(operation => operation.id)
  expect(new Set(ids).size).toBe(ids.length)
})

test('paths, parameters and schemas follow from the handler files and the contracts', () => {
  expect(route('v1/cards/[key]/links/index.get.ts')).toEqual({ method: 'get', path: '/api/v1/cards/{key}/links' })

  const list = document.paths['/api/v1/projects/{id}/cards'].get
  expect(list.parameters.map(({ name, in: place, required }: { name: string, in: string, required: boolean }) => [name, place, required])).toEqual([
    ['id', 'path', true], ['label', 'query', false], ['epic', 'query', false], ['status', 'query', false], ['assignee', 'query', false], ['field', 'query', false], ['archived', 'query', false]
  ])
  expect(list.parameters[1].schema).toMatchObject({ type: 'array', items: { format: 'uuid' } })

  const { CardList, CardSummary, CreateCard } = document.components.schemas
  expect(CardList).toEqual({ type: 'array', items: { $ref: '#/components/schemas/CardSummary' } })
  expect(CreateCard).toMatchObject({ required: ['title'], additionalProperties: false })
  // A later version may add fields to a response.
  expect(CardSummary).not.toHaveProperty('additionalProperties')
})

test('the same parameter name is described by what it is the id of', () => {
  const [id, key] = document.paths['/api/v1/projects/{id}/sections/{key}'].patch.parameters
  expect(id).toMatchObject({ name: 'id', description: 'The project id.' })
  expect(key.schema).toEqual({ type: 'string', minLength: 1, maxLength: 36 })
  expect(document.paths['/api/v1/cards/{key}'].get.parameters[0].schema).toHaveProperty('pattern')
  expect(document.paths['/api/v1/tokens/{id}'].delete.parameters[0]).not.toHaveProperty('description')
})

test('answers that are not JSON or not an error object say so', () => {
  expect(Object.keys(document.paths['/api/v1/live'].get.responses[200].content)).toEqual(['text/event-stream'])
  const { responses } = document.paths['/api/health'].get
  expect(Object.keys(responses)).toEqual(['200', '5XX'])
  expect(responses['5XX'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/Health' })
})

test('exactly the create operations of a project and in a project take an Idempotency-Key', () => {
  const retryable = Object.values(document.paths).flatMap(path => Object.values(path as Record<string, { operationId: string, parameters: { name: string, in: string }[] }>))
    .filter(operation => operation.parameters.some(parameter => parameter.in === 'header' && parameter.name === 'Idempotency-Key'))
    .map(operation => operation.operationId)
  expect(retryable.sort()).toEqual([
    'createCard', 'createCardType', 'createComment', 'createCustomField', 'createEpic', 'createLabel', 'createProject', 'createReminder', 'createSection', 'createStatus', 'createTask'
  ])
})
