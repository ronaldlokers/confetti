import { randomUUID } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { and, eq } from 'drizzle-orm'
import { expect, inject, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { domainEvent } from '#server/database/schema/domain-event'
import { notification } from '#server/database/schema/notification'
import { project } from '#server/database/schema/project'
import { addAgent } from '#server/services/projects/agents'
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

const readTools = [
  'getCard', 'getProject', 'getProjectEstimates', 'getProjectOverview', 'listAttachments', 'listBacklogCards', 'listBoardCards', 'listCardEvents', 'listCardLinks', 'listCardPullRequests', 'listComments', 'listCustomFields',
  'listEpics', 'listLabels', 'listMembers', 'listMyReminders', 'listNotifications', 'listPastSprints', 'listProjectEvents', 'listProjects', 'listReminders', 'listRepositories', 'listSections', 'listStatuses', 'listTableCards', 'searchCards'
]
const writeTools = [
  'addCardLabel', 'addReaction', 'archiveCard', 'archiveProject', 'completeReminder', 'completeSprint', 'createCard', 'createCardLink', 'createComment',
  'createCustomField', 'createEpic', 'createLabel', 'createReminder', 'createSection', 'createStatus', 'createTask', 'deleteAttachment', 'deleteCardLink', 'deleteComment', 'deleteReminder',
  'deleteSection', 'deleteStatus', 'disconnectRepository', 'linkPullRequest', 'moveBacklogCards', 'moveCard', 'moveSection', 'moveTask', 'orderCustomFields',
  'orderStatuses', 'readAllNotifications', 'readNotification', 'removeCardLabel', 'removeReaction', 'renameSection', 'restoreCard', 'restoreProject', 'setBoardSection',
  'setCardEpic', 'setProjectMode', 'setSectionType', 'snoozeReminder', 'startSprint', 'unlinkPullRequest', 'unreadNotification', 'unwatchCard', 'updateCard',
  'updateComment', 'updateCustomField', 'updateLabel', 'updateProject', 'updateReminder', 'updateStatus', 'watchCard'
]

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
  const issue = async (read: boolean, write: boolean, canCreateProjects = false) => (await createToken(database, ownerId, {
    name: 'Test',
    expiresAt: new Date(Date.now() + 60_000),
    projects: read || write ? [{ projectId: allowed.id, read, write }] : [],
    canCreateProjects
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

  expect(tools.map(({ name }) => name).sort()).toEqual(readTools)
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
    [`projects/${allowed.id}/custom-fields`, { name: 'Venue', type: 'text' }],
    [`cards/${card}/comments`, { body: 'Use the *long* ladder' }],
    [`cards/${card}/links`, { kind: 'relates_to', target: `${allowed.prefix}-2` }]
  ] as const) {
    const created = await rest(secret, path, body)
    expect(created.ok, `${path}: ${await created.text()}`).toBe(true)
  }
  await database.insert(connectedRepository).values({ connectorId: 'fixture', projectId: allowed.id, externalId: '1', name: 'example/party', url: 'https://fixture.example/party' })

  const { call } = await connect(secret)
  const inProject = {
    listSections: 'sections', listStatuses: 'statuses', listLabels: 'labels', listRepositories: 'repositories', listCustomFields: 'custom-fields', listEpics: 'epics', listMembers: 'members',
    listPastSprints: 'past-sprints', listBacklogCards: 'cards', listBoardCards: 'board/cards', searchCards: 'cards/search', listTableCards: 'cards/table'
  }
  Object.assign(inProject, { getProjectOverview: 'overview', listProjectEvents: 'timeline', getProjectEstimates: 'estimates' })
  const onCard = { getCard: '', listComments: '/comments', listCardEvents: '/events', listCardLinks: '/links', listCardPullRequests: '/pull-requests' }

  const answers: Record<string, unknown> = {}
  const matchesRest = async (name: string, path: string, inputs: Record<string, unknown>[]) => {
    const response = await rest(secret, path)
    expect(response.status, path).toBe(200)
    answers[name] = await response.json()
    for (const input of inputs) expect(await call(name, input), name).toEqual({ isError: false, body: answers[name] })
  }
  await matchesRest('listProjects', 'projects', [{}])
  await matchesRest('getProject', `projects/${allowed.id}`, [{ project: allowed.prefix }])
  for (const [name, path] of Object.entries(inProject)) {
    await matchesRest(name, `projects/${allowed.id}/${path}`, [{ project: allowed.prefix }, { project: allowed.prefix.toLowerCase() }, { project: allowed.id }])
  }
  for (const [name, path] of Object.entries(onCard)) await matchesRest(name, `cards/${card}${path}`, [{ key: card }])
  // Two empty lists would be equal too.
  for (const [name, text] of Object.entries({
    listProjects: 'Allowed', listLabels: 'Decoration', listRepositories: 'example/party', listCustomFields: 'Venue', listEpics: 'Birthday', listBacklogCards: 'Hang the garlands', getCard: 'Hang the garlands',
    listComments: 'long* ladder', listCardEvents: 'card.created', listCardLinks: `${allowed.prefix}-2`, getProjectEstimates: 'Inbox'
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

test('lists the write tools only to a token that may write', async () => {
  const { ownerId, allowed, issue } = await seed()
  const viewer = await addAgent(database, ownerId, allowed.id, { name: 'Watcher', role: 'viewer' })
  const member = await addAgent(database, ownerId, allowed.id, { name: 'Helper', role: 'member' })
  const list = async (secret: string) => (await (await connect(secret)).client.listTools()).tools
  const names = async (secret: string) => (await list(secret)).map(({ name }) => name).sort()

  expect(await names((await issue(true, false)).secret)).toEqual(readTools)
  expect(await names((viewer as { secret: string }).secret)).toEqual(readTools)
  expect(await names((member as { secret: string }).secret)).toEqual([...readTools, ...writeTools].sort())

  expect(await names((await issue(false, false, true)).secret)).toEqual([...readTools, ...writeTools, 'createProject'].sort())

  const tools = await list((await issue(true, true)).secret)
  const tool = (name: string) => tools.find(tool => tool.name === name)!
  expect(tools.filter(({ annotations }) => !annotations?.readOnlyHint).map(({ name }) => name).sort()).toEqual(writeTools)
  expect(tool('createCard').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
  expect(tool('updateCard').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
  // Archiving can be undone, so it carries no warning; a delete does.
  for (const name of ['archiveCard', 'archiveProject']) expect(tool(name).annotations, name).toMatchObject({ destructiveHint: false })
  for (const name of ['deleteComment', 'deleteSection', 'deleteStatus', 'disconnectRepository', 'removeReaction']) expect(tool(name).annotations, name).toMatchObject({ destructiveHint: true })
  expect(tool('createCustomField').inputSchema.required).toEqual(['project', 'name', 'type', 'idempotencyKey'])
  expect(tool('createCard').inputSchema.required).toEqual(['project', 'title', 'idempotencyKey'])
  expect(tool('updateCard').inputSchema.required).toEqual(['key'])
  expect(tool('moveCard').inputSchema.required).toEqual(['key', 'backlogSection', 'beforeCardKey'])
  expect(tool('addCardLabel').inputSchema.required).toEqual(['key', 'labelId'])
})

test('an agent does the daily card work, under its own name', async () => {
  const { ownerId, allowed, issue } = await seed()
  const owner = (await issue(true, true)).secret
  const create = async (path: string, body: object) => (await rest(owner, `projects/${allowed.id}/${path}`, body)).json()
  const label = await create('labels', { name: 'Decoration' })
  const field = await create('custom-fields', { name: 'Venue', type: 'text' })
  const added = await addAgent(database, ownerId, allowed.id, { name: 'Helper', role: 'member' }) as { agent: { userId: string }, secret: string }
  const { call } = await connect(added.secret)
  const run = async (name: string, input: Record<string, unknown>) => {
    const { isError, body } = await call(name, input)
    expect(isError, `${name}: ${JSON.stringify(body)}`).toBe(false)
    return body
  }
  const project = allowed.prefix
  const once = () => ({ idempotencyKey: randomUUID() })

  const { key } = await run('createCard', { project, title: 'Hang the garlands', labelIds: [label.id], ...once() })
  const { key: other } = await run('createCard', { project: allowed.id, title: 'Blow up balloons', ...once() })
  const { key: epicKey } = await run('createEpic', { project, title: 'Birthday', ...once() })
  await run('createTask', { key, title: 'Find the ladder', ...once() })
  const detail = () => run('getCard', { key })
  expect(await detail()).toMatchObject({ title: 'Hang the garlands', labels: [{ name: 'Decoration' }], tasks: [{ title: 'Find the ladder' }] })

  await run('updateCard', {
    key, title: 'Hang all garlands', description: 'In the *garden*', priority: 'high', estimate: 3, status: 'In Progress',
    assigneeIds: [added.agent.userId], customFields: { [field.id]: 'Garden' }
  })
  await run('setCardEpic', { key, epicKey })
  await run('removeCardLabel', { key, labelId: label.id })
  expect(await detail()).toMatchObject({
    title: 'Hang all garlands', description: 'In the *garden*', priority: 'high', estimate: 3, status: 'in_progress',
    assignees: [{ name: 'Helper', agent: true }], customFields: [{ name: 'Venue', value: 'Garden' }], epic: { key: epicKey }, labels: []
  })
  await run('setCardEpic', { key, epicKey: null })
  await run('addCardLabel', { key, labelId: label.id })
  await run('moveCard', { key, backlogSection: 'ready', beforeCardKey: null })
  expect(await detail()).toMatchObject({ epic: null, labels: [{ name: 'Decoration' }], backlogSection: 'ready' })
  await run('moveBacklogCards', { project, fromSection: 'ready', toSection: 'refined', cardKeys: [key] })
  expect(await detail()).toMatchObject({ backlogSection: 'refined' })

  const comment = await run('createComment', { key, body: 'Use the long ladder', ...once() })
  await run('updateComment', { key, commentId: comment.id, body: 'Use the *short* ladder' })
  expect(await run('listComments', { key })).toMatchObject([{ body: 'Use the *short* ladder', author: { name: 'Helper', agent: true } }])

  const link = await run('createCardLink', { key, target: other, kind: 'blocks' })
  expect(await run('listCardLinks', { key: other })).toMatchObject([{ key, relationship: 'blocked_by' }])
  await run('deleteCardLink', { key, linkId: link.id })
  expect(await run('listCardLinks', { key: other })).toEqual([])

  const reminder = await run('createReminder', { key, at: '2030-01-01T09:00:00Z', timeZone: 'Europe/Amsterdam', ...once() })
  await run('updateReminder', { key, reminderId: reminder.id, note: 'Order cake' })
  await run('snoozeReminder', { key, reminderId: reminder.id, until: '2030-01-02T09:00:00Z' })
  expect(await run('listReminders', { key })).toMatchObject([{ note: 'Order cake', at: '2030-01-02T09:00:00.000Z' }])
  await run('completeReminder', { key, reminderId: reminder.id, at: '2030-01-02T09:00:00Z' })
  expect(await run('listReminders', { key })).toEqual([])
  const dropped = await run('createReminder', { key, at: '2030-01-01T09:00:00Z', timeZone: 'UTC', ...once() })
  await run('deleteReminder', { key, reminderId: dropped.id })
  const relative = { fieldId: null, days: -1, time: '09:00' }
  expect(await run('createReminder', { key, relative, timeZone: 'UTC', ...once() })).toMatchObject({ relative })

  await database.insert(connectedRepository).values({ connectorId: 'fixture', projectId: allowed.id, externalId: 'party', name: 'example/party', url: 'https://fixture.example/party' })
  const linked = await run('linkPullRequest', { key, url: 'https://fixture.example/party/pull/1' })
  expect(await run('listCardPullRequests', { key })).toMatchObject({ items: [{ id: linked.id, repository: 'example/party', number: 1 }] })
  await run('unlinkPullRequest', { key, pullRequestId: linked.id })
  expect(await run('listCardPullRequests', { key })).toMatchObject({ items: [] })

  const events = await database.select({ type: domainEvent.type, actorId: domainEvent.actorId }).from(domainEvent)
    .where(and(eq(domainEvent.projectId, allowed.id), eq(domainEvent.actorId, added.agent.userId)))
  expect(new Set(events.map(({ type }) => type))).toEqual(new Set([
    'card.created', 'card.updated', 'card.moved', 'card.assignee.added', 'card.label.added', 'card.label.removed', 'card.custom_field.changed',
    'card.link.changed', 'card.pull_request.changed', 'card.reminder.changed', 'comment.created', 'comment.updated'
  ]))
  const history = (await run('listCardEvents', { key })) as { type: string, actor: object }[]
  expect(history.find(({ type }) => type === 'card.updated')!.actor).toMatchObject({ name: 'Helper', agent: true })
})

test('a token reaches only the notifications of its own projects', async () => {
  const { ownerId, allowed, other, issue } = await seed()
  // An agent of each project mentions the owner.
  for (const [target, title] of [[allowed, 'Inside'], [other, 'Outside']] as const) {
    const { secret } = await addAgent(database, ownerId, target.id, { name: `${title} agent`, role: 'member' }) as { secret: string }
    const { key } = await (await rest(secret, `projects/${target.id}/cards`, { title })).json()
    expect((await rest(secret, `cards/${key}/comments`, { body: `[@Owner](/people/${ownerId})` })).status).toBe(201)
  }
  const stored = () => database.select({ id: notification.id, projectId: notification.projectId, readAt: notification.readAt })
    .from(notification).where(eq(notification.userId, ownerId))
  const all = await stored()
  const idIn = (projectId: string) => all.find(row => row.projectId === projectId)!.id
  const inside = idIn(allowed.id)
  const read = async () => Object.fromEntries((await stored()).map(row => [row.projectId, row.readAt !== null]))

  const { client, call, refusal } = await connect((await issue(true, true)).secret)
  const listed = async (input = {}) => {
    const { body } = await call('listNotifications', input)
    return [body.items.map((item: { card: { title: string } }) => item.card.title), body.unread]
  }
  expect(await listed()).toEqual([['Inside'], 1])
  expect(await listed({ project: allowed.prefix })).toEqual([['Inside'], 1])
  expect(await listed({ project: other.id })).toEqual([[], 0])
  expect(await refusal('listNotifications', { project: other.prefix })).toBe('not_found')
  expect(await refusal('readNotification', { id: idIn(other.id) })).toBe('not_found')

  // These answer 204, so there is no body to parse.
  const done = async (name: string, input = {}) => expect(await client.callTool({ name, arguments: input }), name).toMatchObject({ isError: false })
  await done('readNotification', { id: inside })
  expect(await read()).toEqual({ [allowed.id]: true, [other.id]: false })
  await done('unreadNotification', { id: inside })
  expect(await read()).toEqual({ [allowed.id]: false, [other.id]: false })
  await done('readAllNotifications')
  expect(await read()).toEqual({ [allowed.id]: true, [other.id]: false })

  const reader = (await issue(true, false)).secret
  for (const [method, path] of [['PUT', `${inside}/read`], ['DELETE', `${inside}/read`], ['POST', 'read']]) {
    const response = await fetch(url(`/api/v1/notifications/${path}`), { method, headers: { authorization: `Bearer ${reader}` } })
    expect(response.status, `${method} ${path}`).toBe(403)
  }
  expect(await read()).toEqual({ [allowed.id]: true, [other.id]: false })
})

test('a token with the permission creates a project once and works in it', async () => {
  const { ownerId, allowed, issue } = await seed()
  const { call, refusal } = await connect((await issue(false, false, true)).secret)
  const owned = () => database.$count(project, eq(project.ownerId, ownerId))
  expect((await call('listProjects')).body).toEqual([])

  const attempt = { name: 'Housewarming', prefix: uniquePrefix(), idempotencyKey: 'first' }
  const created = await call('createProject', attempt)
  expect(created.isError, JSON.stringify(created.body)).toBe(false)
  expect(await call('createProject', attempt)).toEqual(created)
  expect(await owned()).toBe(3)
  expect(await refusal('createProject', { ...attempt, name: 'Other' })).toBe('conflict')
  expect(await refusal('createProject', { ...attempt, prefix: uniquePrefix() })).toBe('conflict')
  expect(await refusal('createProject', { ...attempt, idempotencyKey: undefined })).toBe('validation')
  expect(await refusal('createProject', { ...attempt, idempotencyKey: 'second' })).toBe('conflict')

  expect((await call('listProjects')).body).toMatchObject([{ id: created.body.id }])
  expect(await call('createCard', { project: attempt.prefix, title: 'Hang the garlands', idempotencyKey: 'card' })).toMatchObject({ isError: false })
  // It says nothing about the projects that were there already.
  expect(await refusal('getProject', { project: allowed.prefix })).toBe('not_found')
  expect(await owned()).toBe(3)
})

test('a token without the permission and an agent create no project', async () => {
  const { ownerId, allowed, issue } = await seed()
  const agent = await addAgent(database, ownerId, allowed.id, { name: 'Helper', role: 'member' }) as { secret: string }
  for (const secret of [(await issue(true, true)).secret, agent.secret]) {
    const refused = await rest(secret, 'projects', { name: 'Housewarming', prefix: uniquePrefix() })
    expect(refused.status).toBe(403)
    expect(apiErrorSchema.parse(await refused.json()).error.code).toBe('forbidden')
  }
  expect(await database.$count(project, eq(project.ownerId, ownerId))).toBe(2)
})

test('a create tool called again with its idempotency key creates nothing', async () => {
  const { allowed, issue } = await seed()
  const { call, refusal } = await connect((await issue(true, true)).secret)
  const project = allowed.prefix
  const { key } = (await call('createCard', { project, title: 'Hang the garlands', idempotencyKey: 'first' })).body
  const cards = () => database.$count(card, eq(card.projectId, allowed.id))

  for (const [name, input, field] of [
    ['createCard', { project }, 'title'], ['createEpic', { project }, 'title'], ['createTask', { key }, 'title'], ['createComment', { key }, 'body']
  ] as const) {
    const before = await cards()
    const attempt = { ...input, [field]: 'Once', idempotencyKey: name }
    const created = await call(name, attempt)
    expect(created.isError, name).toBe(false)
    expect(await call(name, attempt), name).toEqual(created)
    expect(await cards(), name).toBe(before + (name === 'createComment' ? 0 : 1))
    expect(await refusal(name, { ...attempt, [field]: 'Twice' }), name).toBe('conflict')
    for (const idempotencyKey of [undefined, '', 'with space', 'caf\u00E9 \u2713', 'line\nbreak', 7]) {
      expect(await refusal(name, { ...attempt, idempotencyKey }), `${name} ${idempotencyKey}`).toBe('validation')
    }
    expect(await cards(), name).toBe(before + (name === 'createComment' ? 0 : 1))
  }
  expect((await call('listComments', { key })).body).toHaveLength(1)

  for (const [name, list, input] of [
    ['createSection', 'listSections', {}], ['createStatus', 'listStatuses', { category: 'todo' }], ['createLabel', 'listLabels', {}],
    ['createCustomField', 'listCustomFields', { type: 'text' }]
  ] as const) {
    const named = async () => (await call(list, { project })).body.items.filter((item: { name: string }) => item.name === 'Once').length
    const attempt = { project, ...input, name: 'Once', idempotencyKey: name }
    const created = await call(name, attempt)
    expect(created.isError, `${name}: ${JSON.stringify(created.body)}`).toBe(false)
    expect(await call(name, attempt), name).toEqual(created)
    expect(await named(), name).toBe(1)
    expect(await refusal(name, { ...attempt, name: 'Twice' }), name).toBe('conflict')
    expect(await refusal(name, { ...attempt, idempotencyKey: undefined }), name).toBe('validation')
  }
})

test('an owner sets up a board, runs a sprint and tidies up', async () => {
  const { allowed, issue } = await seed()
  const { call, refusal } = await connect((await issue(true, true)).secret)
  const project = allowed.prefix
  const run = async (name: string, input: Record<string, unknown> = {}) => {
    const { isError, body } = await call(name, { ...input })
    expect(isError, `${name}: ${JSON.stringify(body)}`).toBe(false)
    return body
  }
  const create = (name: string, input: Record<string, unknown>) => run(name, { ...input, idempotencyKey: randomUUID() })
  const items = async (name: string) => (await run(name, { project })).items as { id: string, key: string, name: string, type: string }[]
  const names = async (name: string) => (await items(name)).map(item => item.name)

  // Sections and sprints
  await run('setProjectMode', { project, mode: 'sprints' })
  const later = await create('createSection', { project, name: 'Later' })
  await run('renameSection', { project, key: later.key, name: 'Someday' })
  await run('moveSection', { project, key: later.key, beforeKey: 'inbox' })
  expect((await names('listSections')).indexOf('Someday')).toBeLessThan((await names('listSections')).indexOf('Inbox'))
  await run('setSectionType', { project, key: later.key, type: 'sprint' })
  const { key } = await create('createCard', { project, title: 'Hang the garlands', backlogSection: later.key })
  await run('startSprint', { project, key: later.key, endDate: '2999-01-01' })
  await run('completeSprint', { project, key: later.key, destinationKey: 'ready' })
  expect(await run('getCard', { key })).toMatchObject({ backlogSection: 'ready' })
  const spare = await create('createSection', { project, name: 'Spare' })
  await run('moveBacklogCards', { project, fromSection: 'ready', toSection: spare.key, cardKeys: [key] })
  await run('deleteSection', { project, key: spare.key, destinationKey: 'refined' })
  expect(await run('getCard', { key })).toMatchObject({ backlogSection: 'refined' })
  expect(await names('listSections')).not.toContain('Spare')
  expect(await refusal('deleteSection', { project, key: '../statuses' })).toBe('validation')
  await run('setProjectMode', { project, mode: 'kanban' })
  await run('setBoardSection', { project, sectionKey: 'refined' })
  expect(await run('listSections', { project })).toMatchObject({ mode: 'kanban', boardSectionKey: 'refined' })

  // Statuses
  const review = await create('createStatus', { project, name: 'Review', category: 'in_progress' })
  await run('updateStatus', { project, statusId: review.id, name: 'In Review' })
  await run('orderStatuses', { project, ids: (await items('listStatuses')).map(status => status.id).reverse() })
  expect((await names('listStatuses'))[0]).toBe('In Review')
  await run('updateCard', { key, status: 'In Review' })
  const todo = (await items('listStatuses')).find(status => status.name === 'To Do')!
  await run('deleteStatus', { project, statusId: review.id, moveTo: todo.id })
  expect(await run('getCard', { key })).toMatchObject({ statusName: 'To Do' })

  // Custom fields and labels
  const venue = await create('createCustomField', { project, name: 'Venue', type: 'text' })
  const size = await create('createCustomField', { project, name: 'Size', type: 'single_select', options: [{ name: 'Big' }] })
  await run('updateCustomField', { project, fieldId: venue.id, name: 'Place' })
  await run('orderCustomFields', { project, ids: [size.id, venue.id] })
  expect(await names('listCustomFields')).toEqual(['Size', 'Place'])
  const label = await create('createLabel', { project, name: 'Decor' })
  await run('updateLabel', { project, labelId: label.id, name: 'Decoration' })
  expect(await names('listLabels')).toEqual(['Decoration'])

  // Repositories: only a connector connects one, after the person signed in at its service.
  await database.insert(connectedRepository).values({ connectorId: 'fixture', projectId: allowed.id, externalId: '1', name: 'example/party', url: 'https://fixture.example/party' })
  const [repository] = await items('listRepositories')
  expect(repository).toMatchObject({ name: 'example/party' })
  expect(await run('disconnectRepository', { project, repositoryId: repository!.id })).toEqual({})
  expect(await names('listRepositories')).toEqual([])

  // Cards, comments and reactions
  const first = await create('createTask', { key, title: 'First' })
  const second = await create('createTask', { key, title: 'Second' })
  await run('moveTask', { key: second.key, beforeTaskKey: first.key })
  expect((await run('getCard', { key })).tasks.map((task: { title: string }) => task.title)).toEqual(['Second', 'First'])
  await run('unwatchCard', { key })
  expect((await run('getCard', { key })).watchers).toEqual([])
  await run('watchCard', { key })
  expect((await run('getCard', { key })).watchers).toHaveLength(1)
  const comment = await create('createComment', { key, body: 'Use the long ladder' })
  await run('addReaction', { key, commentId: comment.id, emoji: '\u{1F389}' })
  expect((await run('listComments', { key }))[0].reactions).toHaveLength(1)
  await run('removeReaction', { key, commentId: comment.id, emoji: '\u{1F389}' })
  expect((await run('listComments', { key }))[0].reactions).toEqual([])
  expect(await refusal('addReaction', { key, commentId: comment.id, emoji: '../..' })).toBe('validation')
  await run('deleteComment', { key, commentId: comment.id })
  expect(await run('listComments', { key })).toMatchObject([{ body: null }])
  await run('archiveCard', { key })
  expect((await run('getCard', { key })).archivedAt).not.toBeNull()
  await run('restoreCard', { key })
  expect((await run('getCard', { key })).archivedAt).toBeNull()
  await run('updateProject', { project, name: 'Party' })
  expect(await run('getProject', { project })).toMatchObject({ name: 'Party' })
  await run('archiveProject', { project })
  expect((await run('getProject', { project })).archivedAt).not.toBeNull()
  await run('restoreProject', { project })
  expect((await run('getProject', { project })).archivedAt).toBeNull()
})

test('refuses writes outside the scope, and invalid input, without changing anything', async () => {
  const { ownerId, allowed, other, issue } = await seed()
  const writer = await connect((await issue(true, true)).secret)
  const { key } = (await writer.call('createCard', { project: allowed.prefix, title: 'Hang the garlands', idempotencyKey: 'first' })).body
  const mixed = await connect((await createToken(database, ownerId, {
    name: 'Mixed',
    expiresAt: new Date(Date.now() + 60_000),
    projects: [{ projectId: allowed.id, read: true, write: false }, { projectId: other.id, read: true, write: true }]
  }))!.secret)
  const viewer = await connect((await addAgent(database, ownerId, allowed.id, { name: 'Watcher', role: 'viewer' }) as { secret: string }).secret)
  const reader = await connect((await issue(true, false)).secret)
  const state = async () => ({
    card: (await writer.call('getCard', { key })).body,
    cards: await database.$count(card, eq(card.projectId, allowed.id)),
    events: await database.$count(domainEvent, eq(domainEvent.projectId, allowed.id))
  })
  const before = await state()

  const id = randomUUID()
  const inputs: Record<string, Record<string, unknown>> = {
    createCard: { project: allowed.prefix, title: 'No', idempotencyKey: id },
    createEpic: { project: allowed.prefix, title: 'No', idempotencyKey: id },
    createTask: { key, title: 'No', idempotencyKey: id },
    createComment: { key, body: 'No', idempotencyKey: id },
    updateComment: { key, commentId: id, body: 'No' },
    updateCard: { key, title: 'No' },
    moveCard: { key, backlogSection: 'ready', beforeCardKey: null },
    moveBacklogCards: { project: allowed.prefix, fromSection: 'inbox', toSection: 'ready', cardKeys: [key] },
    setCardEpic: { key, epicKey: null },
    addCardLabel: { key, labelId: id },
    removeCardLabel: { key, labelId: id },
    createCardLink: { key, target: `${other.prefix}-1`, kind: 'blocks' },
    deleteCardLink: { key, linkId: id },
    linkPullRequest: { key, url: 'https://fixture.example/party/pull/1' },
    unlinkPullRequest: { key, pullRequestId: id },
    createReminder: { key, at: '2030-01-01T09:00:00Z', timeZone: 'UTC', idempotencyKey: id },
    updateReminder: { key, reminderId: id, note: 'No' },
    deleteReminder: { key, reminderId: id },
    completeReminder: { key, reminderId: id, at: '2030-01-01T09:00:00Z' },
    snoozeReminder: { key, reminderId: id, until: '2030-01-02T09:00:00Z' },
    archiveCard: { key },
    restoreCard: { key },
    watchCard: { key },
    unwatchCard: { key },
    moveTask: { key, beforeTaskKey: null },
    deleteComment: { key, commentId: id },
    addReaction: { key, commentId: id, emoji: '\u{1F389}' },
    removeReaction: { key, commentId: id, emoji: '\u{1F389}' },
    createSection: { project: allowed.prefix, name: 'No', idempotencyKey: id },
    renameSection: { project: allowed.prefix, key: 'ready', name: 'No' },
    moveSection: { project: allowed.prefix, key: 'ready', beforeKey: null },
    setSectionType: { project: allowed.prefix, key: 'ready', type: 'sprint' },
    deleteSection: { project: allowed.prefix, key: 'ready' },
    startSprint: { project: allowed.prefix, key: 'ready', endDate: '2999-01-01' },
    completeSprint: { project: allowed.prefix, key: 'ready' },
    createStatus: { project: allowed.prefix, name: 'No', category: 'todo', idempotencyKey: id },
    updateStatus: { project: allowed.prefix, statusId: id, name: 'No' },
    orderStatuses: { project: allowed.prefix, ids: [id] },
    deleteStatus: { project: allowed.prefix, statusId: id },
    createCustomField: { project: allowed.prefix, name: 'No', type: 'text', idempotencyKey: id },
    updateCustomField: { project: allowed.prefix, fieldId: id, name: 'No' },
    orderCustomFields: { project: allowed.prefix, ids: [id] },
    deleteAttachment: { key, attachmentId: id },
    createLabel: { project: allowed.prefix, name: 'No', idempotencyKey: id },
    updateLabel: { project: allowed.prefix, labelId: id, name: 'No' },
    disconnectRepository: { project: allowed.prefix, repositoryId: id },
    setProjectMode: { project: allowed.prefix, mode: 'sprints' },
    setBoardSection: { project: allowed.prefix, sectionKey: 'ready' },
    archiveProject: { project: allowed.prefix },
    restoreProject: { project: allowed.prefix },
    updateProject: { project: allowed.prefix, name: 'Party' }
  }
  // Those of notifications are not about one project; their own test refuses them.
  expect(Object.keys(inputs).sort()).toEqual(writeTools.filter(name => !name.includes('Notification')))
  for (const [name, input] of Object.entries(inputs)) {
    expect(await mixed.refusal(name, input), name).toBe('forbidden')
    for (const { client } of [viewer, reader]) {
      await expect(client.callTool({ name, arguments: input }), name).rejects.toThrow(/not found/i)
    }
  }

  expect(await writer.refusal('createCard', { project: other.prefix, title: 'No', idempotencyKey: id })).toBe('not_found')
  expect(await writer.refusal('createCard', { project: other.id, title: 'No', idempotencyKey: id })).toBe('forbidden')
  expect(await writer.refusal('updateCard', { key })).toBe('validation')
  expect(await writer.refusal('updateCard', { key, titel: 'No' })).toBe('validation')
  expect(await writer.refusal('updateCard', { key: `${key}/archive`, title: 'No' })).toBe('validation')
  expect(await writer.refusal('removeCardLabel', { key, labelId: '../..' })).toBe('validation')
  expect(await writer.refusal('removeCardLabel', { key })).toBe('validation')
  expect(await state()).toEqual(before)
})
