import { randomUUID } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { and, eq } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { session, user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { createDefaultSections } from '#server/services/projects/sections'
import { mcpCallHeader } from '#server/utils/mcp-call'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup, type CreatedRows } from '~~/test/e2e-cleanup'
import { createTestAccount } from '~~/test/fixtures/auth'
import { createOAuthApp, origin, redirectUri, resource, signIn } from '~~/test/helpers/oauth'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { removeProjectOwner, syncProjectOwners } from '~~/test/helpers/project-owners'

let rows: CreatedRows = {}
registerCleanup(() => {
  const created = rows
  rows = {}
  return created
})

/** A signed-in person with a project, and an app that asks for access. */
async function seed() {
  const account = await createTestAccount({ name: 'Robin Host' })
  rows.email = account.email
  const [person] = await database.select().from(user).where(eq(user.email, account.email))
  rows.userId = person!.id
  const party = { id: randomUUID(), prefix: uniquePrefix() }
  rows.projectId = party.id
  await database.insert(project).values({ ...party, name: 'Party', ownerId: person!.id })
  await syncProjectOwners(database)
  await createDefaultSections(database, party.id)

  const app = await createOAuthApp()
  const browser = await signIn(account)
  const connect = async (read = true, write = true) => {
    const query = await browser.openConsent(app.authorizeUrl())
    return browser.answer({ query, accept: true, projects: [{ projectId: party.id, read, write }] })
  }
  return { personId: person!.id, party, app, browser, connect }
}

async function callTool(accessToken: string, name: string, input: Record<string, unknown> = {}) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: { authorization: `Bearer ${accessToken}` } } }))
  const { content, isError } = await client.callTool({ name, arguments: input })
  const { text } = (content as { text: string }[])[0]!
  return { isError: isError ?? false, body: isError && !text.startsWith('{') ? text : JSON.parse(text) }
}

const listTools = (headers: Record<string, string>) => fetch(resource, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
})
const bearer = (secret: string) => ({ authorization: `Bearer ${secret}` })

await setupE2e()

test('an app finds out where to sign in', async () => {
  const refused = await fetch(resource, { method: 'POST' })
  expect(refused.status).toBe(401)
  expect(refused.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`)

  for (const path of ['oauth-protected-resource/mcp', 'oauth-protected-resource']) {
    const metadata = await fetch(`${origin}/.well-known/${path}`)
    expect(await metadata.json()).toMatchObject({ resource, authorization_servers: [origin] })
  }

  const server = await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json()
  expect(server).toMatchObject({
    issuer: origin,
    authorization_endpoint: `${origin}/api/auth/oauth2/authorize`,
    token_endpoint: `${origin}/api/auth/oauth2/token`,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['mcp', 'offline_access'],
    grant_types_supported: ['authorization_code', 'refresh_token']
  })
  expect(server.token_endpoint_auth_methods_supported).toEqual(expect.arrayContaining(['none', 'private_key_jwt']))
  expect(server).not.toHaveProperty('registration_endpoint')
})

test('the REST API does not send an app to the sign-in for MCP', async () => {
  const refused = await fetch(`${origin}/api/v1/projects`)
  expect(refused.status).toBe(401)
  expect(refused.headers.has('www-authenticate')).toBe(false)
})

test.each(['consent', 'continue', 'register', 'create-client', 'get-clients', 'introspect', 'userinfo'])(
  'the endpoint %s of the sign-in library is closed', async (name) => {
    for (const method of ['GET', 'POST']) {
      expect((await fetch(`${origin}/api/auth/oauth2/${name}`, { method })).status).toBe(404)
    }
  })

test('the admin endpoints of the sign-in library are closed', async () => {
  for (const path of ['create-client', 'update-client', 'resources', 'resources/x', 'resources/x/clients/y']) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      expect((await fetch(`${origin}/api/auth/admin/oauth2/${path}`, { method })).status, `${method} ${path}`).toBe(404)
    }
  }
})

test('an app that signed someone in works for them on the MCP endpoint only', async () => {
  const { party, app, connect } = await seed()
  const callback = await connect()
  expect(callback.startsWith(`${redirectUri}?`)).toBe(true)
  expect(Object.fromEntries(new URL(callback).searchParams)).toMatchObject({ state: 'the-state', iss: origin })

  const issued = await app.redeem(callback)
  const tokens = await issued.json()
  expect(issued.status, JSON.stringify(tokens)).toBe(200)
  expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, refresh_token: expect.any(String) })
  const access = tokens.access_token

  expect((await callTool(access, 'listProjects')).body).toMatchObject([{ id: party.id }])
  const created = await callTool(access, 'createCard', { project: party.prefix, title: 'Hang the garlands', idempotencyKey: 'once' })
  expect(created, JSON.stringify(created.body)).toMatchObject({ isError: false })
  const history = (await callTool(access, 'listCardEvents', { key: created.body.key })).body as { actor: object }[]
  expect(history[0]!.actor).toMatchObject({ name: 'Robin Host' })

  // Refused everywhere else, also by the endpoints the tools use.
  for (const path of ['/api/v1/projects', `/api/v1/projects/${party.id}/cards`]) {
    expect((await fetch(origin + path, { headers: bearer(access) })).status, path).toBe(401)
  }
  // The refresh token is not an access token.
  expect((await listTools(bearer(tokens.refresh_token))).status).toBe(401)
})

test('an app creates a project only when the person allowed that, and works in it', async () => {
  const { app, browser, connect } = await seed()
  const project = { name: 'Housewarming', prefix: uniquePrefix(), idempotencyKey: 'once' }
  const without = (await (await app.redeem(await connect())).json()).access_token
  expect(await (await listTools(bearer(without))).text()).not.toContain('"createProject"')

  const query = await browser.openConsent(app.authorizeUrl())
  const { access_token: access } = await (await app.redeem(await browser.answer({ query, accept: true, projects: [], canCreateProjects: true }))).json()
  expect((await callTool(access, 'listProjects')).body).toEqual([])
  const created = await callTool(access, 'createProject', project)
  expect(created, JSON.stringify(created.body)).toMatchObject({ isError: false })
  expect((await callTool(access, 'listProjects')).body).toMatchObject([{ id: created.body.id }])
  expect(await callTool(access, 'createCard', { project: project.prefix, title: 'Hang the garlands', idempotencyKey: 'card' })).toMatchObject({ isError: false })
})

test('a made-up call key is refused, also next to a valid token', async () => {
  const { app, connect } = await seed()
  const { access_token: access } = await (await app.redeem(await connect())).json()
  expect((await listTools(bearer(access))).status).toBe(200)
  const key = { [mcpCallHeader]: randomUUID() }
  expect((await listTools({ ...bearer(access), ...key })).status).toBe(401)
  expect((await fetch(`${origin}/api/v1/projects`, { headers: key })).status).toBe(401)
})

test('a code needs its verifier, and a token without the MCP address is refused', async () => {
  const { app, connect } = await seed()
  const wrong = await app.redeem(await connect(), { code_verifier: 'x'.repeat(43) })
  expect(wrong.status).toBeGreaterThanOrEqual(400)
  expect(await wrong.json()).not.toHaveProperty('access_token')

  const elsewhere = await app.redeem(await connect(), { resource: 'https://other.example/mcp' })
  expect(elsewhere.status).toBe(400)
  expect(await elsewhere.json()).toMatchObject({ error: 'invalid_target' })
})

test('refreshing gives a new token that works', async () => {
  const { app, connect } = await seed()
  const first = await (await app.redeem(await connect())).json()
  const refreshed = await app.token({ grant_type: 'refresh_token', refresh_token: first.refresh_token })
  expect(refreshed.status).toBe(200)
  const second = await refreshed.json()
  expect(second.refresh_token).not.toBe(first.refresh_token)
  expect((await listTools(bearer(second.access_token))).status).toBe(200)

  const unknown = await app.token({ grant_type: 'refresh_token', refresh_token: 'made-up' })
  expect(unknown.status).toBe(400)
  expect(await unknown.json()).toMatchObject({ error: 'invalid_grant' })
})

test('revoking ends the access of the app at once, also after connecting again', async () => {
  const { party, app, browser, connect } = await seed()
  const apps = (method: string, id = '', cookie = browser.cookie) => fetch(`${origin}/api/oauth/apps${id && `/${id}`}`, { method, headers: { cookie } })
  const old = await (await app.redeem(await connect())).json()
  expect((await listTools(bearer(old.access_token))).status).toBe(200)

  const list = await apps('GET')
  expect(list.headers.get('cache-control')).toBe('no-store')
  const { address, apps: [connection] } = await list.json()
  expect(address).toBe(resource)
  expect(connection).toMatchObject({ name: 'Party Planner', host: 'app.example', lastUsedAt: expect.any(String), projects: [{ prefix: party.prefix }] })

  // Someone else neither sees nor revokes it.
  const guest = await createTestAccount()
  try {
    const { cookie } = await signIn(guest)
    expect((await (await apps('GET', '', cookie)).json()).apps).toEqual([])
    expect((await apps('DELETE', connection.id, cookie)).status).toBe(404)
  } finally {
    await database.delete(user).where(eq(user.email, guest.email))
  }
  expect((await listTools(bearer(old.access_token))).status).toBe(200)

  expect((await apps('DELETE', 'not-an-id')).status).toBe(404)
  // The code of a sign-in that was under way: it was allowed before the revoke, so it must not outlive it.
  const pendingCode = await connect()
  expect((await apps('DELETE', connection.id)).ok).toBe(true)
  expect((await listTools(bearer(old.access_token))).status).toBe(401)
  const refresh = (token: string) => app.token({ grant_type: 'refresh_token', refresh_token: token })
  const refused = await refresh(old.refresh_token)
  expect(refused.status).toBe(400)
  expect(await refused.json()).toMatchObject({ error: 'invalid_grant' })
  const late = await (await app.redeem(pendingCode)).json()
  if (late.access_token) expect((await listTools(bearer(late.access_token))).status).toBe(401)

  // Tokens carry their time in whole seconds, and nobody connects again within one.
  await new Promise(resolve => setTimeout(resolve, 1100))
  const fresh = await (await app.redeem(await connect())).json()
  expect((await listTools(bearer(fresh.access_token))).status).toBe(200)
  expect((await listTools(bearer(old.access_token))).status).toBe(401)
  if (late.access_token) {
    expect((await listTools(bearer(late.access_token))).status).toBe(401)
    expect((await refresh(late.refresh_token)).status).toBe(400)
  }
})

test('a lower role and leaving the project apply to the next call', async () => {
  const { personId, party, app, connect } = await seed()
  const { access_token: access } = await (await app.redeem(await connect())).json()
  const create = (idempotencyKey: string) => callTool(access, 'createCard', { project: party.id, title: 'Blow up balloons', idempotencyKey })
  expect((await create('owner')).isError).toBe(false)

  const membership = and(eq(projectMember.projectId, party.id), eq(projectMember.userId, personId))
  await database.update(projectMember).set({ role: 'viewer' }).where(membership)
  expect((await create('viewer').catch(() => ({ isError: true }))).isError).toBe(true)
  expect((await callTool(access, 'listProjects')).body).toHaveLength(1)

  rows.emails = [await removeProjectOwner(database, party.id, personId)]
  expect((await callTool(access, 'listProjects').catch(() => ({ body: [] }))).body).toEqual([])
})

test.each([true, false])('the answer reaches the app when the session is renewed at the same moment (allowed: %s)', async (accept) => {
  const { personId, party, app, browser } = await seed()
  const query = await browser.openConsent(app.authorizeUrl())
  // Better Auth renews a session that is more than a day old.
  await database.update(session).set({ expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000) }).where(eq(session.userId, personId))
  const callback = new URL(await browser.answer(accept ? { query, accept, projects: [{ projectId: party.id, read: true, write: false }] } : { query, accept }))
  expect(callback.href.startsWith(redirectUri)).toBe(true)
  expect(callback.searchParams.has('code')).toBe(accept)
  expect(callback.searchParams.get('error')).toBe(accept ? null : 'access_denied')
})
