import { createHash, randomUUID } from 'node:crypto'

import { eq, inArray } from 'drizzle-orm'
import { beforeEach, expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { personalAccessToken, tokenProject } from '#server/database/schema/personal-access-token'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { createToken, listTokens, lookupToken, revokeToken } from './personal-access-tokens'
import { database } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'

const ownerId = randomUUID()
const otherId = randomUUID()
const projectId = randomUUID()
const secondId = randomUUID()
const foreignId = randomUUID()
const [firstPrefix, secondPrefix, foreignPrefix] = [uniquePrefix(), uniquePrefix(), uniquePrefix()]
const input = {
  name: ' Backlog export ',
  expiresAt: new Date(Date.now() + 86_400_000),
  projects: [{ projectId, read: true, write: false }]
}

beforeEach(async () => {
  await database.insert(user).values([ownerId, otherId].map(id => ({ id, name: 'Owner', email: `${id}@example.com` })))
  await database.insert(project).values([
    { id: projectId, name: 'First', prefix: firstPrefix, ownerId },
    { id: secondId, name: 'Second', prefix: secondPrefix, ownerId },
    { id: foreignId, name: 'Other', prefix: foreignPrefix, ownerId: otherId }
  ])
  await database.insert(projectMember).values([
    { projectId, userId: ownerId, role: 'owner' },
    { projectId: secondId, userId: ownerId, role: 'owner' },
    { projectId: foreignId, userId: otherId, role: 'owner' }
  ])
  return async () => {
    await database.delete(project).where(inArray(project.ownerId, [ownerId, otherId]))
    await database.delete(user).where(inArray(user.id, [ownerId, otherId]))
  }
})

test('stores only the digest and resolves the exact capabilities for each owned project', async () => {
  const projects = [...input.projects, { projectId: secondId, read: true, write: true }]
  const { id, secret } = (await createToken(database, ownerId, { ...input, projects }))!
  expect(secret).toMatch(/^cft_[A-Za-z0-9_-]{43}$/)
  const [row] = await database.select().from(personalAccessToken).where(eq(personalAccessToken.id, id))
  expect(row).toEqual({
    id, ownerId, name: 'Backlog export', prefix: secret.slice(0, 12), expiresAt: input.expiresAt,
    tokenHash: createHash('sha256').update(secret).digest('hex'),
    createdAt: expect.any(Date), lastUsedAt: null, revokedAt: null, canCreateProjects: false
  })
  const resolved = await lookupToken(database, secret)
  expect(resolved).toEqual({
    id, kind: 'token', ownerId, canCreateProjects: false,
    projects: expect.arrayContaining([
      { ...projects[0], prefix: firstPrefix },
      { ...projects[1], prefix: secondPrefix }
    ])
  })
  expect(resolved?.projects).toHaveLength(2)
  expect(await lookupToken(database, row!.tokenHash)).toBeUndefined()
  expect(await lookupToken(database, 'cft_' + 'a'.repeat(43))).toBeUndefined()
  await database.delete(project).where(eq(project.id, secondId))
  expect((await lookupToken(database, secret))?.projects).toEqual([{ ...input.projects[0], prefix: firstPrefix }])
})

test('may create projects without having one yet', async () => {
  const { secret } = (await createToken(database, ownerId, { ...input, projects: [], canCreateProjects: true }))!
  expect(await lookupToken(database, secret)).toMatchObject({ canCreateProjects: true, projects: [] })
  expect(await listTokens(database, ownerId)).toMatchObject([{ canCreateProjects: true, projects: [] }])
})

test('only the owner can revoke, and revocation immediately prevents lookup', async () => {
  const { id, secret } = (await createToken(database, ownerId, input))!
  expect(await revokeToken(database, otherId, id)).toBeUndefined()
  expect(await lookupToken(database, secret)).toBeDefined()
  expect(await revokeToken(database, ownerId, id)).toEqual({ id })
  expect(await lookupToken(database, secret)).toBeUndefined()
  expect(await revokeToken(database, ownerId, id)).toBeUndefined()
  const [row] = await database.select().from(personalAccessToken).where(eq(personalAccessToken.id, id))
  expect(row?.revokedAt).toBeInstanceOf(Date)
})

test('expired tokens remain stored and cannot authenticate', async () => {
  const { id, secret } = (await createToken(database, ownerId, input))!
  await database.update(personalAccessToken).set({ expiresAt: new Date(0) }).where(eq(personalAccessToken.id, id))
  expect(await lookupToken(database, secret)).toBeUndefined()
  const [row] = await database.select().from(personalAccessToken).where(eq(personalAccessToken.id, id))
  expect(row).toMatchObject({ expiresAt: new Date(0), revokedAt: null })
})

test('rejects invalid input and mixed ownership without issuing a partial token', async () => {
  for (const invalid of [
    { name: ' ' }, { expiresAt: new Date(0) }, { projects: [] },
    { projects: [...input.projects, ...input.projects] },
    { projects: [{ projectId, read: false, write: false }] }
  ]) {
    await expect(createToken(database, ownerId, { ...input, ...invalid })).rejects.toThrow()
  }
  for (const id of [foreignId, randomUUID()]) {
    const projects = [...input.projects, { projectId: id, read: true, write: true }]
    expect(await createToken(database, ownerId, { ...input, projects })).toBeUndefined()
  }
  expect(await database.select().from(personalAccessToken).where(eq(personalAccessToken.ownerId, ownerId))).toEqual([])
  expect(await database.select().from(tokenProject).where(eq(tokenProject.projectId, projectId))).toEqual([])
})

test('a token never does more than the role: a Viewer write token only reads, and a role change applies at once', async () => {
  const scope = (id: string) => ({ projectId: id, read: true, write: true })
  await database.insert(projectMember).values({ projectId: foreignId, userId: ownerId, role: 'viewer' })
  const { secret } = (await createToken(database, ownerId, { ...input, projects: [scope(projectId), scope(foreignId)] }))!
  const access = async () => Object.fromEntries((await lookupToken(database, secret))!.projects.map(({ prefix, read, write }) => [prefix, { read, write }]))
  expect(await access()).toEqual({ [firstPrefix]: { read: true, write: true }, [foreignPrefix]: { read: true, write: false } })

  await database.update(projectMember).set({ role: 'member' }).where(eq(projectMember.projectId, foreignId))
  await database.update(projectMember).set({ role: 'viewer' }).where(eq(projectMember.projectId, projectId))
  expect(await access()).toEqual({ [firstPrefix]: { read: true, write: false }, [foreignPrefix]: { read: true, write: true } })
})

test('lost access drops the project from the token and shows in the list, and a person outside the project cannot add it', async () => {
  const { id, secret } = (await createToken(database, ownerId, { ...input, projects: [{ projectId, read: true, write: true }] }))!
  await database.delete(projectMember).where(eq(projectMember.projectId, projectId))
  expect((await lookupToken(database, secret))?.projects).toEqual([])
  const [listed] = await listTokens(database, ownerId)
  expect(listed).toMatchObject({ id, projects: [{ projectId, name: firstPrefix, role: null, read: true, write: true, access: { read: false, write: false } }] })
  expect(await createToken(database, ownerId, input)).toBeUndefined()
})
