import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, expect, inject, test, vi } from 'vitest'

import { user } from '#server/database/schema/auth'
import { connectorSecret } from '#server/database/schema/connector-secret'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { createToken } from '#server/services/tokens/personal-access-tokens'
import { createState } from '#server/utils/connector-state'
import type { ConnectorPageResponse } from '#shared/contracts/connectors'
import { setupE2e } from '~~/test/e2e'
import { database, deleteCreatedRows, type CreatedRows } from '~~/test/e2e-cleanup'
import { createTestAccount } from '~~/test/fixtures/auth'
import { reserveAdministration, setAdministrator } from '~~/test/helpers/administration'
import { uniquePrefix } from '~~/test/helpers/prefix'

await setupE2e()
reserveAdministration()

const rows: Required<Pick<CreatedRows, 'emails'>> = { emails: [] }
afterAll(() => deleteCreatedRows(rows))
afterEach(() => {
  vi.useRealTimers()
})

interface Person { id: string, name: string, cookie: string }
const host = inject('e2eHost')

function call(who: Person | null, method: 'GET' | 'POST', path: string, body?: object) {
  return fetch(new URL(`/api/${path}`, host), {
    method,
    redirect: 'manual',
    headers: { ...who && { cookie: who.cookie }, 'content-type': 'application/json' },
    body: body && JSON.stringify(body)
  })
}

async function person(name: string): Promise<Person> {
  const account = await createTestAccount({ name: `${name} ${randomUUID().slice(0, 8)}` })
  rows.emails.push(account.email)
  const response = await call(null, 'POST', 'auth/sign-in/email', { email: account.email, password: account.password })
  expect(response.status).toBe(200)
  const [found] = await database.select({ id: user.id }).from(user).where(eq(user.email, account.email))
  // The very first account of the database became administrator by itself.
  await setAdministrator(found!.id, false)
  return { id: found!.id, name: account.name, cookie: response.headers.getSetCookie().map(line => line.split(';')[0]).join('; ') }
}

let admin: Person, owner: Person, member: Person, viewer: Person, outsider: Person
let projectId = ''
let projectPage = ''
const adminPage = 'v1/admin/connectors/fixture'

beforeAll(async () => {
  admin = await person('Admin')
  owner = await person('Owner')
  member = await person('Member')
  viewer = await person('Viewer')
  outsider = await person('Outsider')
  await setAdministrator(admin.id, true)
  const created = await call(owner, 'POST', 'v1/projects', { name: 'Connected', prefix: uniquePrefix() })
  projectId = (await created.json() as { id: string }).id
  projectPage = `v1/projects/${projectId}/connectors/fixture`
  await database.insert(projectMember).values([
    { projectId, userId: member.id, role: 'member' },
    { projectId, userId: viewer.id, role: 'viewer' }
  ])
}, 120_000)

/** The stored value itself: a second save of the same text would still change it. */
async function stored(name: string) {
  const [row] = await database.select({ value: connectorSecret.value }).from(connectorSecret)
    .where(and(eq(connectorSecret.connectorId, 'fixture'), eq(connectorSecret.name, name)))
  return row?.value
}

const callback = (who: Person | null, state: string, query = 'code=done') => call(who, 'GET', `connectors/fixture/callback?${query}&state=${encodeURIComponent(state)}`)
const target = (response: Response) => {
  const { pathname, search } = new URL(response.headers.get('location')!, host)
  return pathname + search
}

/** The state Confetti gives the connector when an action sends the person away. */
async function startSetup(who: Person, page: string) {
  const response = await call(who, 'POST', `${page}/actions/redirect`, {})
  expect(response.status).toBe(200)
  const { redirect } = await response.json() as { redirect: { url: string, fields: { state: string } } }
  expect(redirect.url).toBe('https://fixture.example/new')
  return redirect.fields.state
}

test('signed-in people see which connectors there are, without anything else about them', async () => {
  const response = await call(viewer, 'GET', 'v1/connectors')
  expect(await response.json()).toEqual([{ id: 'fixture', name: 'Fixture', icon: 'i-tabler-puzzle', scopes: ['admin', 'project'] }])
  expect((await call(null, 'GET', 'v1/connectors')).status).toBe(401)
})

test('only an administrator gets the admin page and runs its actions', async () => {
  const page = await call(admin, 'GET', adminPage)
  expect(page.status).toBe(200)
  expect(await page.json()).toMatchObject({ name: 'Fixture', canEdit: true, description: expect.any(String), children: expect.any(Array) })
  expect((await call(admin, 'POST', `${adminPage}/actions/save`, { values: { title: 'Hi' } })).status).toBe(200)

  expect((await call(owner, 'GET', adminPage)).status).toBe(403)
  expect((await call(owner, 'POST', `${adminPage}/actions/save`, {})).status).toBe(403)
  expect(await stored(`saved admin ${owner.name}`)).toBeUndefined()
})

test('every member reads the project page and only the owner runs its actions', async () => {
  const pages = await Promise.all([owner, member, viewer].map(async who => await (await call(who, 'GET', projectPage)).json() as ConnectorPageResponse))
  expect(pages.map(page => page.canEdit)).toEqual([true, false, false])
  expect((await call(outsider, 'GET', projectPage)).status).toBe(404)

  for (const [who, status] of [[member, 403], [viewer, 403], [outsider, 404]] as const) {
    expect((await call(who, 'POST', `${projectPage}/actions/save`, {})).status).toBe(status)
  }
  expect(await stored(`saved ${projectId}`)).toBeUndefined()

  const saved = await call(owner, 'POST', `${projectPage}/actions/save`, { values: { title: 'Hello' } })
  expect(await saved.json()).toEqual({})
  expect(JSON.stringify(await (await call(viewer, 'GET', projectPage)).json())).toContain('Hello')
})

test('an archived project shows the page and refuses its actions', async () => {
  const before = await stored(`saved ${projectId}`)
  await database.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId))
  try {
    expect(await (await call(owner, 'GET', projectPage)).json()).toMatchObject({ canEdit: false })
    expect((await call(owner, 'POST', `${projectPage}/actions/save`, {})).status).toBe(409)
    expect(await stored(`saved ${projectId}`)).toBe(before)
  } finally {
    await database.update(project).set({ archivedAt: null }).where(eq(project.id, projectId))
  }
})

test('an API token never reaches a connector', async () => {
  const token = (await createToken(database, owner.id, { name: 'Test', expiresAt: new Date(Date.now() + 60_000), projects: [{ projectId, read: true, write: true }], canCreateProjects: true }))!
  const withToken = (method: string, path: string) => fetch(new URL(`/api/${path}`, host), { method, headers: { authorization: `Bearer ${token.secret}` } })
  expect((await withToken('GET', projectPage)).status).toBe(403)
  expect((await withToken('POST', `${projectPage}/actions/save`)).status).toBe(403)
  expect((await withToken('GET', 'v1/connectors')).status).toBe(403)
})

test('an unknown connector is not found, and a failing one is a 502 without details', async () => {
  const unknown = await Promise.all([
    call(admin, 'GET', 'v1/admin/connectors/nope'),
    call(owner, 'GET', `v1/projects/${projectId}/connectors/nope`),
    call(owner, 'POST', `v1/projects/${projectId}/connectors/nope/actions/save`, {}),
    call(null, 'POST', 'connectors/nope/webhook', {})
  ])
  expect(unknown.map(response => response.status)).toEqual([404, 404, 404, 404])

  const failed = await call(owner, 'POST', `${projectPage}/actions/no-such-action`, {})
  expect(failed.status).toBe(502)
  expect(await failed.json()).toEqual({ error: { code: 'internal_error', message: 'Request failed' } })
})

test('a webhook reaches the connector unread, which decides on the answer', async () => {
  const send = (body: string, headers: Record<string, string>) => fetch(new URL('/api/connectors/fixture/webhook', host), { method: 'POST', headers, body })
  expect((await send('{"a": 1}', {})).status).toBe(400)
  expect(await stored('webhook')).toBeUndefined()
  // Not normalized: a signature is over the exact bytes.
  expect((await send('{"a":  1}', { 'X-Fixture-Signature': 'valid', 'content-type': 'application/json' })).status).toBe(202)
  expect(await stored('webhook')).toBeDefined()
  expect((await send('x'.repeat(5 * 1024 * 1024 + 1), { 'x-fixture-signature': 'valid' })).status).toBe(413)
})

test('coming back finishes the setup on the page it started from', async () => {
  const fromAdmin = await callback(admin, await startSetup(admin, adminPage))
  expect([fromAdmin.status, target(fromAdmin)]).toEqual([302, '/admin/connectors/fixture?connectorReturned=1'])
  expect(await stored(`callback admin ${admin.name}`)).toBeDefined()

  const fromProject = await callback(owner, await startSetup(owner, projectPage))
  expect(target(fromProject)).toBe(`/projects/${projectId}/settings?tab=connector-fixture&connectorReturned=1`)
  expect(await stored(`callback ${projectId}`)).toBeDefined()

  const refused = await callback(owner, await startSetup(owner, projectPage), 'code=refused')
  expect(target(refused)).toBe(`/projects/${projectId}/settings?tab=connector-fixture&connectorError=1`)
})

test('coming back is refused for someone else, too late, elsewhere or without the role', async () => {
  const name = `callback ${projectId}`
  const adminName = `callback admin ${admin.name}`
  const before = [await stored(name), await stored(adminName)]
  const state = await startSetup(owner, projectPage)
  const adminState = await startSetup(admin, adminPage)

  expect((await callback(null, state)).status).toBe(401)
  expect((await callback(member, state)).status).toBe(400)
  expect((await callback(owner, `${state}x`)).status).toBe(400)
  expect((await callback(owner, '')).status).toBe(400)

  const setup = { connectorId: 'fixture', scope: 'project' as const, projectId, userId: owner.id }
  expect((await callback(owner, createState({ ...setup, connectorId: 'other' }))).status).toBe(400)
  vi.useFakeTimers({ now: Date.now() - 61 * 60_000, toFake: ['Date'] })
  const expired = createState(setup)
  vi.useRealTimers()
  expect((await callback(owner, expired)).status).toBe(400)

  await setAdministrator(admin.id, false)
  try {
    expect(target(await callback(admin, adminState))).toBe('/admin/connectors/fixture?connectorError=1')
  } finally {
    await setAdministrator(admin.id, true)
  }

  // Signed by Confetti for the person, who is no owner (any more).
  const noOwner = await callback(member, createState({ ...setup, userId: member.id }))
  expect(target(noOwner)).toBe(`/projects/${projectId}/settings?tab=connector-fixture&connectorError=1`)

  expect([await stored(name), await stored(adminName)]).toEqual(before)
  // The same state does work for the person who started it.
  expect(target(await callback(owner, state))).not.toContain('connectorError')
  expect(await stored(name)).not.toBe(before[0])
})
