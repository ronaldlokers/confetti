import { randomUUID } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { eq } from 'drizzle-orm'
import { expect, inject, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { createDefaultSections } from '#server/services/projects/sections'
import { createToken, revokeToken } from '#server/services/tokens/personal-access-tokens'
import { apiErrorSchema } from '#shared/contracts/api-error'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup, type CreatedRows } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

let rows: CreatedRows = {}
let otherRows: CreatedRows = {}
registerCleanup(() => {
  const created = rows
  rows = {}
  return created
})
registerCleanup(() => {
  const created = otherRows
  otherRows = {}
  return created
})

const url = (path: string) => new URL(path, inject('e2eHost'))

/** A project the tokens of `issue` are for, and another one of the same person that they are not for. */
async function seed() {
  const account = await createTestAccount()
  rows.email = account.email
  const [owner] = await database.select().from(user).where(eq(user.email, account.email))
  const ownerId = owner!.id
  rows.userId = ownerId
  const [allowed, other] = [{ id: randomUUID(), prefix: uniquePrefix() }, { id: randomUUID(), prefix: uniquePrefix() }]
  rows.projectId = allowed.id
  otherRows.projectId = other.id
  await database.insert(project).values([{ ...allowed, name: 'Allowed', ownerId }, { ...other, name: 'Other', ownerId }])
  await syncProjectOwners(database)
  await createDefaultSections(database, allowed.id)
  await createDefaultSections(database, other.id)
  const issue = async (read: boolean, write: boolean) => (await createToken(database, ownerId, {
    name: 'Test',
    expiresAt: new Date(Date.now() + 60_000),
    projects: [{ projectId: allowed.id, read, write }]
  }))!
  return { account, ownerId, allowed, other, issue }
}

function rest(secret: string, path: string, body?: object) {
  return fetch(url(`/api/v1/${path}`), {
    method: body ? 'POST' : 'GET',
    headers: { 'authorization': `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
}

async function connect(secret: string, mode: 'legacy' | 'auto' = 'legacy') {
  const client = new Client({ name: 'test', version: '1.0.0' }, { versionNegotiation: { mode } })
  await client.connect(new StreamableHTTPClientTransport(url('/mcp'), { requestInit: { headers: { authorization: `Bearer ${secret}` } } }))
  const call = async (name: string, input: Record<string, unknown> = {}) => {
    const { content, isError } = await client.callTool({ name, arguments: input })
    return { isError: isError ?? false, body: JSON.parse((content as { text: string }[])[0]!.text) }
  }
  /** The code of the standard API error a call answers with. */
  const refusal = async (name: string, input?: Record<string, unknown>) => {
    const { isError, body } = await call(name, input)
    expect(isError, JSON.stringify(body)).toBe(true)
    return apiErrorSchema.parse(body).error.code
  }
  return { client, call, refusal }
}

await setupE2e()

test('accepts only a valid bearer token, never a session', async () => {
  const { account, ownerId, issue } = await seed()
  const token = await issue(true, false)
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  const post = (headers: Record<string, string>, path = '/mcp') => fetch(url(path), {
    method: 'POST', body, headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', ...headers }
  })
  const authorization = `Bearer ${token.secret}`

  expect((await post({ authorization })).status).toBe(200)
  for (const [headers, path] of [
    [{}], [{}, '/mcp/'], [{ authorization: 'Bearer invalid' }], [{ authorization }, `/mcp?token=${token.secret}`]
  ] as [Record<string, string>, string?][]) {
    const refused = await post(headers, path)
    expect(refused.status, `${path} ${Object.keys(headers)}`).toBe(401)
    expect(apiErrorSchema.parse(await refused.json()).error.code).toBe('unauthenticated')
  }

  const page = await openPage('/login')
  await loginTestAccount(page, account)
  expect((await page.request.get(url('/api/v1/projects').href)).status()).toBe(200)
  const withSession = await page.request.post(url('/mcp').href, { data: body, headers: { 'content-type': 'application/json' } })
  expect(withSession.status()).toBe(401)

  await revokeToken(database, ownerId, token.id)
  expect((await post({ authorization })).status).toBe(401)
})

test.each(['legacy', 'auto'] as const)('lists the read tools to a client with %s version negotiation', async (mode) => {
  const { issue } = await seed()
  const { client } = await connect((await issue(true, false)).secret, mode)
  const { tools } = await client.listTools()

  expect(tools.map(({ name }) => name).sort()).toEqual([
    'getCard', 'listBacklogCards', 'listBoardCards', 'listCardEvents', 'listCardLinks', 'listComments', 'listEpics', 'listLabels',
    'listMembers', 'listPastSprints', 'listProjects', 'listSections', 'listStatuses', 'searchCards'
  ])
  expect(tools.every(({ annotations }) => annotations?.readOnlyHint)).toBe(true)
  const backlog = tools.find(({ name }) => name === 'listBacklogCards')!
  expect(backlog.inputSchema).toMatchObject({
    required: ['project'],
    properties: { project: { type: 'string' }, label: { type: 'array', items: { type: 'string' } }, archived: { type: 'boolean' } }
  })
  expect(tools.find(({ name }) => name === 'getCard')!.inputSchema.required).toEqual(['key'])
})

test('every tool answers what REST answers, by project prefix and by id', async () => {
  const { allowed, issue } = await seed()
  const { secret } = await issue(true, true)
  const card = `${allowed.prefix}-1`
  for (const [path, body] of [
    [`projects/${allowed.id}/cards`, { title: 'Hang the garlands' }],
    [`projects/${allowed.id}/cards`, { title: 'Blow up balloons', status: 'in_progress' }],
    [`projects/${allowed.id}/labels`, { name: 'Decoration' }],
    [`projects/${allowed.id}/epics`, { title: 'Birthday' }],
    [`cards/${card}/comments`, { body: 'Use the *long* ladder' }],
    [`cards/${card}/links`, { kind: 'relates_to', target: `${allowed.prefix}-2` }]
  ] as const) {
    const created = await rest(secret, path, body)
    expect(created.ok, `${path}: ${await created.text()}`).toBe(true)
  }

  const { call } = await connect(secret)
  const inProject = {
    listSections: 'sections', listStatuses: 'statuses', listLabels: 'labels', listEpics: 'epics', listMembers: 'members',
    listPastSprints: 'past-sprints', listBacklogCards: 'cards', listBoardCards: 'board/cards', searchCards: 'cards/search'
  }
  const onCard = { getCard: '', listComments: '/comments', listCardEvents: '/events', listCardLinks: '/links' }

  const answers: Record<string, unknown> = {}
  const matchesRest = async (name: string, path: string, inputs: Record<string, unknown>[]) => {
    const response = await rest(secret, path)
    expect(response.status, path).toBe(200)
    answers[name] = await response.json()
    for (const input of inputs) expect(await call(name, input), name).toEqual({ isError: false, body: answers[name] })
  }
  await matchesRest('listProjects', 'projects', [{}])
  for (const [name, path] of Object.entries(inProject)) {
    await matchesRest(name, `projects/${allowed.id}/${path}`, [{ project: allowed.prefix }, { project: allowed.prefix.toLowerCase() }, { project: allowed.id }])
  }
  for (const [name, path] of Object.entries(onCard)) await matchesRest(name, `cards/${card}${path}`, [{ key: card }])
  // Two empty lists would be equal too.
  for (const [name, text] of Object.entries({
    listProjects: 'Allowed', listLabels: 'Decoration', listEpics: 'Birthday', listBacklogCards: 'Hang the garlands', getCard: 'Hang the garlands',
    listComments: 'long* ladder', listCardEvents: 'card.created', listCardLinks: `${allowed.prefix}-2`
  })) expect(JSON.stringify(answers[name]), name).toContain(text)
})

test('passes filters on to REST', async () => {
  const { allowed, issue } = await seed()
  const { secret } = await issue(true, true)
  for (const body of [{ title: 'Hang the garlands' }, { title: 'Blow up balloons', status: 'in_progress' }]) {
    expect((await rest(secret, `projects/${allowed.id}/cards`, body)).status).toBe(201)
  }
  const { call, refusal } = await connect(secret)
  const titles = async (name: string, input: object) =>
    (await call(name, { project: allowed.prefix, ...input })).body.map(({ title }: { title: string }) => title).sort()

  expect(await titles('listBacklogCards', { archived: false })).toEqual(['Blow up balloons', 'Hang the garlands'])
  expect(await titles('listBacklogCards', { status: ['in_progress'] })).toEqual(['Blow up balloons'])
  expect(await titles('listBacklogCards', { status: ['todo', 'in_progress'] })).toEqual(['Blow up balloons', 'Hang the garlands'])
  expect(await titles('listBacklogCards', { archived: true })).toEqual([])
  expect(await titles('searchCards', { q: 'garlands & more' })).toEqual([])
  expect(await titles('searchCards', { q: 'garlands' })).toEqual(['Hang the garlands'])

  const invalid = await rest(secret, `projects/${allowed.id}/cards?status=nope`)
  expect(invalid.status).toBe(400)
  expect(await call('listBacklogCards', { project: allowed.prefix, status: ['nope'] })).toEqual({ isError: true, body: await invalid.json() })
  expect(await refusal('listBacklogCards')).toBe('validation')
  expect(await refusal('getCard')).toBe('validation')
  expect(await refusal('getCard', { key: '../projects' })).toBe('validation')
  expect(await refusal('getCard', { key: `${allowed.prefix}-999` })).toBe('not_found')
})

test('a token reads only its own project, and only with the read scope', async () => {
  const { allowed, other, issue } = await seed()
  const writer = (await issue(true, true)).secret
  expect((await rest(writer, `projects/${allowed.id}/cards`, { title: 'Hang the garlands' })).status).toBe(201)

  const reader = await connect((await issue(true, false)).secret)
  expect((await reader.call('listProjects')).body.map(({ id }: { id: string }) => id)).toEqual([allowed.id])
  expect((await reader.call('listBacklogCards', { project: allowed.prefix })).isError).toBe(false)
  expect(await reader.refusal('listBacklogCards', { project: other.id })).toBe('forbidden')
  expect(await reader.refusal('listBacklogCards', { project: other.prefix })).toBe('not_found')
  expect(await reader.refusal('listBacklogCards', { project: randomUUID() })).toBe('not_found')
  expect(await reader.refusal('getCard', { key: `${other.prefix}-1` })).toBe('forbidden')

  const writeOnly = await connect((await issue(false, true)).secret)
  expect((await writeOnly.call('listProjects')).body).toEqual([])
  expect(await writeOnly.refusal('listBacklogCards', { project: allowed.prefix })).toBe('forbidden')
  expect(await writeOnly.refusal('getCard', { key: `${allowed.prefix}-1` })).toBe('forbidden')
})
