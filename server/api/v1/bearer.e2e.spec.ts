import { randomUUID } from 'node:crypto'
import { createPage } from '@nuxt/test-utils/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, inject, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { personalAccessToken } from '#server/database/schema/personal-access-token'
import { project } from '#server/database/schema/project'
import { createDefaultSections } from '#server/services/projects/sections'
import { createToken, revokeToken } from '#server/services/tokens/personal-access-tokens'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup, type CreatedRows } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'

let rows: CreatedRows = {}
registerCleanup(() => {
  const created = rows
  rows = {}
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
  await database.insert(project).values({ id: projectId, name: 'Allowed', prefix: 'CF', ownerId })
  await createDefaultSections(database, projectId)
  const issue = async (read: boolean, write: boolean) => (await createToken(database, ownerId, {
    name: 'Test',
    expiresAt: new Date(Date.now() + 60_000),
    projects: [{ projectId, read, write }]
  }))!
  return { account, ownerId, projectId, issue }
}

function request(secret: string, path: string, method = 'GET', body?: object) {
  return fetch(new URL('/api/v1/' + path, inject('e2eHost')), {
    method,
    headers: { 'authorization': `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
}

describe('project-scoped bearer credentials', async () => {
  await setupE2e()

  test('rejects invalid, expired, revoked and query credentials even with a session', async () => {
    const { account, ownerId, projectId, issue } = await seed()
    const token = await issue(true, false)
    const page = await createPage('/login')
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
    await database.insert(project).values({ id: other, name: 'Excluded', prefix: 'EX', ownerId })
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
      expect((await request(reader, 'cards/CF-1')).status).toBe(200)
      expect((await request(reader, 'cards/EX-1/events')).status).toBe(403)
      expect((await request(writer, 'cards/EX-1', 'PATCH')).status).toBe(403)
      expect((await request(reader, 'cards/CF-1/tasks', 'POST')).status).toBe(403)
      expect((await request(writer, 'cards/CF-1', 'PATCH', { title: 'Updated' })).status).toBe(200)
      expect((await request(reader, 'cards/CF-1', 'DELETE')).status).toBe(403)
    } finally {
      await database.delete(project).where(eq(project.id, other))
    }
  })
})
