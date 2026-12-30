import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { expect, inject, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { createCard } from '#server/services/cards/create-card'
import { createDefaultSections } from '#server/services/projects/sections'
import { createToken } from '#server/services/tokens/personal-access-tokens'
import { ATTACHMENT_MAX_BYTES } from '#shared/contracts/attachment'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup, type CreatedRows } from '~~/test/e2e-cleanup'
import { createTestAccount } from '~~/test/fixtures/auth'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

let rows: CreatedRows = {}
registerCleanup(() => {
  const created = rows
  rows = {}
  return created
})

await setupE2e()

test('uploads, lists, downloads and deletes a file, within the limit and the scopes of the token', async () => {
  const account = await createTestAccount()
  rows.email = account.email
  const [owner] = await database.select().from(user).where(eq(user.email, account.email))
  const ownerId = owner!.id
  rows.userId = ownerId
  const [projectId, prefix] = [randomUUID(), uniquePrefix()]
  rows.projectId = projectId
  await database.insert(project).values({ id: projectId, prefix, name: 'Files', ownerId })
  await syncProjectOwners(database)
  await createDefaultSections(database, projectId)
  const { key } = await createCard(database, ownerId, projectId, { title: 'Apply', description: null, backlogSection: 'ready' })
  const token = async (write: boolean) => (await createToken(database, ownerId, {
    name: 'Test', expiresAt: new Date(Date.now() + 60_000), projects: [{ projectId, read: true, write }], canCreateProjects: false
  }))!.secret
  const [writer, reader] = [await token(true), await token(false)]

  const request = (secret: string, path = '', init: RequestInit & { duplex?: 'half' } = {}) => fetch(new URL(`/api/v1/cards/${key}/attachments${path}`, inject('e2eHost')), {
    ...init, headers: { authorization: `Bearer ${secret}`, ...init.headers as Record<string, string> }
  })
  const upload = (secret: string, body: BodyInit, type = 'application/octet-stream', name = `<a "b">'é.html`) =>
    request(secret, `?name=${encodeURIComponent(name)}`, { method: 'POST', body, headers: { 'content-type': type }, duplex: 'half' })
  const list = async () => (await request(reader)).json()

  expect((await upload(reader, 'x')).status).toBe(403)
  expect((await upload(writer, 'x', 'text/plain')).status).toBe(400)
  expect((await upload(writer, 'x', 'application/octet-stream', '/')).status).toBe(400)
  const tooLarge = new Uint8Array(ATTACHMENT_MAX_BYTES + 1)
  expect((await upload(writer, tooLarge)).status).toBe(413)
  // Without a Content-Length.
  expect((await upload(writer, new Blob([tooLarge]).stream())).status).toBe(413)
  expect(await list()).toEqual([])

  const limit = await upload(writer, new Uint8Array(ATTACHMENT_MAX_BYTES), undefined, 'limit.bin')
  expect(limit.status).toBe(201)
  const added = await upload(writer, '<script>alert(1)</script>')
  const file = await added.json()
  expect(file).toMatchObject({ name: `<a "b">'é.html`, size: 25 })
  expect((await list()).map((item: { name: string }) => item.name)).toEqual([file.name, 'limit.bin'])

  const download = await request(reader, `/${file.id}`)
  expect(download.status).toBe(200)
  expect(download.headers.get('content-type')).toBe('application/octet-stream')
  expect(download.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''%3Ca%20%22b%22%3E%27%C3%A9.html`)
  expect(download.headers.get('x-content-type-options')).toBe('nosniff')
  expect(await download.text()).toBe('<script>alert(1)</script>')

  expect((await request(reader, `/${file.id}`, { method: 'DELETE' })).status).toBe(403)
  expect((await request(writer, `/${randomUUID()}`)).status).toBe(404)
  expect((await request(writer, `/${file.id}`, { method: 'DELETE' })).status).toBe(204)
  expect((await list()).map((item: { name: string }) => item.name)).toEqual(['limit.bin'])
})
