import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { describe, expect, inject, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { personalAccessToken } from '#server/database/schema/personal-access-token'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { changeLink } from '#server/services/cards/card-links'
import { createCard } from '#server/services/cards/create-card'
import { createDefaultSections } from '#server/services/projects/sections'
import { createToken, revokeToken } from '#server/services/tokens/personal-access-tokens'
import { apiErrorSchema } from '#shared/contracts/api-error'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup, type CreatedRows } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const excludedPrefix = uniquePrefix()
const privatePrefix = uniquePrefix()
const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const created = rows
  rows = {}
  return created
})

let hiddenRows: CreatedRows = {}
registerCleanup(() => {
  const created = hiddenRows
  hiddenRows = {}
  return created
})

async function seed() {
  const account = await createTestAccount()
  rows.email = account.email
  const [owner] = await database.select().from(user).where(eq(user.email, account.email))
  const ownerId = owner!.id
  const projectId = randomUUID()
  rows.userId = ownerId
  rows.projectId = projectId
  await database.insert(project).values({ id: projectId, name: 'Allowed', prefix, ownerId })
  await syncProjectOwners(database)
  await createDefaultSections(database, projectId)
  const issue = async (read: boolean, write: boolean) => (await createToken(database, ownerId, {
    name: 'Test',
    expiresAt: new Date(Date.now() + 60_000),
    projects: [{ projectId, read, write }]
  }))!
  return { account, ownerId, projectId, issue }
}

function request(credentials: string | Record<string, string>, path: string, method = 'GET', body?: object) {
  const headers = typeof credentials === 'string' ? { authorization: `Bearer ${credentials}` } : credentials
  return fetch(new URL('/api/v1/' + path, inject('e2eHost')), {
    method,
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
}

await setupE2e()

describe('project-scoped bearer credentials', () => {
  test('rejects invalid, expired, revoked and query credentials even with a session', async () => {
    const { account, ownerId, projectId, issue } = await seed()
    const token = await issue(true, false)
    const page = await openPage('/login')
    await loginTestAccount(page, account)
    const api = page.request
    const url = new URL('/api/v1/projects', page.url()).href
    expect((await api.get(url)).status()).toBe(200)
    for (const authorization of ['Basic invalid', 'Bearer invalid', 'Bearer cft_' + 'a'.repeat(43)]) {
      expect((await api.get(url, { headers: { authorization } })).status()).toBe(401)
    }
    for (const key of ['token', 'access_token', 'other']) {
      expect((await api.get(url, { params: { [key]: token.secret } })).status()).toBe(401)
    }
    const headers = { authorization: `Bearer ${token.secret}` }
    expect((await api.post(`${url}/${projectId}/cards`, { headers, data: { title: 'Denied' } })).status()).toBe(403)
    await revokeToken(database, ownerId, token.id)
    expect((await api.get(url, { headers })).status()).toBe(401)
    const expired = await issue(true, true)
    await database.update(personalAccessToken).set({ expiresAt: new Date(0) }).where(eq(personalAccessToken.id, expired.id))
    expect((await request(expired.secret, 'projects')).status).toBe(401)
  })

  test('filters lists and enforces independent capabilities on projects, cards and nested routes', async () => {
    const { projectId, ownerId, issue } = await seed()
    const other = randomUUID()
    await database.insert(project).values({ id: other, name: 'Excluded', prefix: excludedPrefix, ownerId })
    await syncProjectOwners(database)
    try {
      const reader = (await issue(true, false)).secret
      const writer = (await issue(false, true)).secret
      const cards = `projects/${projectId}/cards`
      expect(await (await request(reader, 'projects')).json()).toEqual([expect.objectContaining({ id: projectId })])
      expect(await (await request(writer, 'projects')).json()).toEqual([])
      expect((await request(reader, cards)).status).toBe(200)
      expect((await request(writer, cards)).status).toBe(403)
      expect((await request(reader, `projects/${other}`)).status).toBe(403)
      expect((await request(writer, 'projects', 'POST')).status).toBe(403)
      expect((await request(writer, `projects/${other}/sections/inbox`, 'PATCH')).status).toBe(403)
      expect((await request(reader, cards, 'POST', { title: 'Denied' })).status).toBe(403)
      expect((await request(writer, cards, 'POST', { title: 'Allowed' })).status).toBe(201)
      expect((await request(reader, `cards/${prefix}-1`)).status).toBe(200)
      expect((await request(reader, `cards/${excludedPrefix}-1/events`)).status).toBe(403)
      expect((await request(writer, `cards/${excludedPrefix}-1`, 'PATCH')).status).toBe(403)
      expect((await request(reader, `cards/${prefix}-1/tasks`, 'POST')).status).toBe(403)
      expect((await request(writer, `cards/${prefix}-1`, 'PATCH', { title: 'Updated' })).status).toBe(200)
      expect((await request(reader, `cards/${prefix}-1`, 'DELETE')).status).toBe(403)
    } finally {
      await database.delete(project).where(eq(project.id, other))
    }
  })

  test('follows the owner\'s project role with the next request', async () => {
    const { projectId, ownerId, issue } = await seed()
    const { secret } = await issue(true, true)
    const cards = `projects/${projectId}/cards`
    expect((await request(secret, cards, 'POST', { title: 'As owner' })).status).toBe(201)
    await database.update(projectMember).set({ role: 'viewer' }).where(eq(projectMember.projectId, projectId))
    expect((await request(secret, cards)).status).toBe(200)
    expect((await request(secret, cards, 'POST', { title: 'As viewer' })).status).toBe(403)
    await database.delete(projectMember).where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, ownerId)))
    expect((await request(secret, cards)).status).toBe(404)
  })

  test('hides cross-project blockers and link activity from a token that cannot read the other project', async () => {
    const { projectId, ownerId, issue } = await seed()
    const other = randomUUID()
    hiddenRows.projectId = other
    await database.insert(project).values({ id: other, name: 'Excluded', prefix: excludedPrefix, ownerId })
    await syncProjectOwners(database)
    await createDefaultSections(database, other)
    const inbox = { description: null, backlogSection: 'ready' }
    const blocked = await createCard(database, ownerId, projectId, { title: 'Blocked', ...inbox })
    const blocker = await createCard(database, ownerId, other, { title: 'Secret blocker', ...inbox })
    await changeLink(database, ownerId, blocker.key, { kind: 'blocks', target: blocked.key })

    const both = (await createToken(database, ownerId, {
      name: 'Both', expiresAt: new Date(Date.now() + 60_000),
      projects: [{ projectId, read: true, write: false }, { projectId: other, read: true, write: false }]
    }))!.secret
    const reader = (await issue(true, false)).secret
    const read = async (token: string, path: string) => JSON.stringify(await (await request(token, path)).json())
    const paths = [`cards/${blocked.key}`, `cards/${blocked.key}/events`, `projects/${projectId}/cards`]
    for (const path of paths) {
      expect(await read(both, path), path).toContain(blocker.key)
      const hidden = await read(reader, path)
      expect(hidden, path).not.toContain(blocker.key)
      expect(hidden, path).not.toContain('Secret blocker')
    }
  })
})

describe('v1 session and bearer parity', () => {
  test('applies the same validation, business rules and visibility to every route', { timeout: 30_000 }, async () => {
    const { account, projectId, issue } = await seed()
    const { secret } = await issue(true, true)
    const page = await openPage('/login')
    await loginTestAccount(page, account)
    const cookie = (await page.context().cookies()).map(item => `${item.name}=${item.value}`).join('; ')

    const client = (headers: Record<string, string>) => async (method: string, path: string, body?: object) => {
      const response = await request(headers, path, method, body)
      expect(response.headers.get('content-type')).toContain('application/json')
      const data = await response.json()
      if (!response.ok) apiErrorSchema.parse(data)
      return { status: response.status, data }
    }
    const session = client({ cookie })
    const bearer = client({ authorization: `Bearer ${secret}` })
    async function both(method: string, path: string, status: number, body?: object) {
      const expected = await session(method, path, body)
      expect(expected.status, `${method} ${path}`).toBe(status)
      expect(await bearer(method, path, body), `${method} ${path}`).toEqual(expected)
      return expected.data
    }

    const base = `projects/${projectId}`
    const sections = `${base}/sections`
    const card = `cards/${prefix}-1`
    const duplicate = { name: 'Duplicate', prefix }
    expect(await client({})('GET', 'projects')).toEqual({
      status: 401, data: { error: { code: 'unauthenticated', message: 'Unauthorized' } }
    })
    // Only a session can create a project. Tokens always require an existing project.
    expect(await session('POST', 'projects', duplicate)).toMatchObject({ status: 409, data: { error: { code: 'conflict' } } })
    expect(await bearer('POST', 'projects', duplicate)).toMatchObject({ status: 403, data: { error: { code: 'forbidden' } } })

    expect(await session('POST', `${base}/cards`, { title: 'First' })).toMatchObject({ status: 201 })
    expect(await bearer('PATCH', card, { title: 'Edited' })).toMatchObject({ status: 200 })
    for (const path of ['projects', base, sections, card, `${card}/events`, ...[
      'cards', 'board/cards', 'epics', 'overview', 'timeline', 'past-sprints'
    ].map(route => `${base}/${route}`)]) {
      await both('GET', path, 200)
    }

    expect(await both('POST', `${base}/cards`, 400, { title: '' })).toMatchObject({
      error: { code: 'validation', details: [{ path: ['title'] }] }
    })
    await both('POST', `${base}/epics`, 400, {})
    await both('PATCH', `${base}/mode`, 400, { mode: 'unknown' })
    await both('PATCH', `${base}/board`, 422, { sectionKey: 'missing' })
    expect(await both('PATCH', `${base}/backlog/cards`, 409, {
      fromSection: 'inbox', toSection: 'inbox', cardKeys: [`${prefix}-1`]
    })).toMatchObject({ error: { code: 'conflict' } })

    await both('POST', sections, 422, { name: 'Sprint', type: 'sprint' })
    await both('PATCH', `${sections}/missing`, 404, { name: 'Renamed' })
    await both('PATCH', `${sections}/ready/position`, 422, { beforeKey: null })
    await both('PATCH', `${sections}/inbox/type`, 422, { type: 'sprint' })
    await both('POST', `${sections}/ready/start`, 422, { endDate: '2099-12-01' })
    await both('POST', `${sections}/ready/complete`, 422, {})
    await both('DELETE', `${sections}/inbox`, 422)

    await both('GET', 'cards/invalid', 404)
    await both('PATCH', card, 400, {})
    await both('PATCH', `${card}/epic`, 422, { epicKey: `${prefix}-99` })
    await both('PATCH', `${card}/position`, 422, { backlogSection: 'missing', beforeCardKey: null })
    await both('POST', `cards/${prefix}-99/tasks`, 404, { title: 'Task' })
    await both('PATCH', `${card}/tasks/position`, 404, { beforeTaskKey: null })
    await both('DELETE', `cards/${prefix}-99`, 404)

    const other = randomUUID()
    await database.insert(user).values({ id: other, name: 'Other', email: `${other}@example.com` })
    try {
      const id = randomUUID()
      await database.insert(project).values({ id, ownerId: other, name: 'Private', prefix: privatePrefix })
      await syncProjectOwners(database)
      expect(await both('GET', `projects/${id}`, 404)).toMatchObject({ error: { code: 'not_found' } })
      await both('POST', `projects/${id}/cards`, 404, { title: 'Denied' })
      await both('GET', `cards/${privatePrefix}-1`, 404)
    } finally {
      await database.delete(project).where(eq(project.ownerId, other))
      await database.delete(user).where(eq(user.id, other))
    }
  })
})
