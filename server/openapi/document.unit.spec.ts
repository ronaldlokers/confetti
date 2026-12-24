import { readdirSync } from 'node:fs'

import { Validator } from '@seriousme/openapi-schema-validator'
import { expect, test } from 'vitest'

import { accessRules } from '~~/test/access-rules'
import { openApiDocument, route } from './document'
import { operations } from './operations'

// Handlers the document does not describe yet. Document a new handler in operations.ts instead of adding it here.
const notYetDocumented = [
  'v1/invites/[secret]/index.get.ts',
  'v1/invites/[secret]/join.post.ts',
  'v1/live.get.ts',
  'v1/notifications/[id]/read.delete.ts',
  'v1/notifications/[id]/read.put.ts',
  'v1/notifications/index.get.ts',
  'v1/notifications/read.post.ts',
  'v1/projects/[id].get.ts',
  'v1/projects/[id].patch.ts',
  'v1/projects/[id]/agents/[agentId].delete.ts',
  'v1/projects/[id]/agents/[agentId].patch.ts',
  'v1/projects/[id]/agents/[agentId]/token.post.ts',
  'v1/projects/[id]/agents/index.get.ts',
  'v1/projects/[id]/agents/index.post.ts',
  'v1/projects/[id]/archive.post.ts',
  'v1/projects/[id]/assignees.get.ts',
  'v1/projects/[id]/board.patch.ts',
  'v1/projects/[id]/custom-fields/[fieldId].patch.ts',
  'v1/projects/[id]/custom-fields/index.get.ts',
  'v1/projects/[id]/custom-fields/index.post.ts',
  'v1/projects/[id]/custom-fields/order.put.ts',
  'v1/projects/[id]/estimates.get.ts',
  'v1/projects/[id]/invites/[inviteId].delete.ts',
  'v1/projects/[id]/invites/index.get.ts',
  'v1/projects/[id]/invites/index.post.ts',
  'v1/projects/[id]/members/[userId].delete.ts',
  'v1/projects/[id]/members/[userId].patch.ts',
  'v1/projects/[id]/members/index.get.ts',
  'v1/projects/[id]/members/index.post.ts',
  'v1/projects/[id]/mentionable.get.ts',
  'v1/projects/[id]/mode.patch.ts',
  'v1/projects/[id]/overview.get.ts',
  'v1/projects/[id]/past-sprints.get.ts',
  'v1/projects/[id]/people.get.ts',
  'v1/projects/[id]/restore.post.ts',
  'v1/projects/[id]/sections.get.ts',
  'v1/projects/[id]/sections.post.ts',
  'v1/projects/[id]/sections/[key].delete.ts',
  'v1/projects/[id]/sections/[key].patch.ts',
  'v1/projects/[id]/sections/[key]/complete.post.ts',
  'v1/projects/[id]/sections/[key]/position.patch.ts',
  'v1/projects/[id]/sections/[key]/start.post.ts',
  'v1/projects/[id]/sections/[key]/type.patch.ts',
  'v1/projects/[id]/statuses.get.ts',
  'v1/projects/[id]/statuses.post.ts',
  'v1/projects/[id]/statuses/[statusId].delete.ts',
  'v1/projects/[id]/statuses/[statusId].patch.ts',
  'v1/projects/[id]/statuses/order.put.ts',
  'v1/projects/[id]/timeline.get.ts',
  'v1/projects/index.get.ts',
  'v1/projects/index.post.ts',
  'v1/tokens/[id].delete.ts',
  'v1/tokens/index.get.ts',
  'v1/tokens/index.post.ts'
]

const document = openApiDocument('1.2.3')

test('every versioned API handler is in the document or on the not-yet-documented list, and never both', () => {
  const handlers = readdirSync('server/api', { recursive: true, encoding: 'utf8' })
    .filter(file => file.startsWith('v1/') && file.endsWith('.ts') && !file.endsWith('.spec.ts'))
  expect([...Object.keys(operations), ...notYetDocumented].sort()).toEqual(handlers.sort())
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
    // No documented operation needs a browser session yet; one that does has to say so.
    if (rule.access === 'account') expect(rule.token, file).toBe(true)
    if (rule.access === 'project') expect(rule.session, file).toBeUndefined()
  }
  expect(document.paths['/api/v1/cards/{key}'].get.security).toEqual([{ token: ['read'] }, { session: [] }])
  expect(document.paths['/api/v1/cards/{key}'].patch.security).toEqual([{ token: ['write'] }, { session: [] }])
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
    ['id', 'path', true], ['label', 'query', false], ['epic', 'query', false], ['status', 'query', false], ['assignee', 'query', false], ['archived', 'query', false]
  ])
  expect(list.parameters[1].schema).toMatchObject({ type: 'array', items: { format: 'uuid' } })

  const { CardList, CardSummary, CreateCard } = document.components.schemas
  expect(CardList).toEqual({ type: 'array', items: { $ref: '#/components/schemas/CardSummary' } })
  expect(CreateCard).toMatchObject({ required: ['title'], additionalProperties: false })
  // A later version may add fields to a response.
  expect(CardSummary).not.toHaveProperty('additionalProperties')
})
