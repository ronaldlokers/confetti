import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { oauthClient } from '#server/database/schema/oauth'
import { personalAccessToken } from '#server/database/schema/personal-access-token'
import { project } from '#server/database/schema/project'
import { lookupConnectedApp, revokeConnectedApp, saveConnectedApp } from '#server/services/oauth/connected-apps'
import { createProject } from '#server/services/projects/create-project'
import { createToken, lookupToken, revokeToken } from './personal-access-tokens'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { uniquePrefix } from '~~/test/helpers/prefix'

const ownerId = randomUUID()
const clientId = `https://app.example/${randomUUID()}`

async function seed(database: DatabaseTransaction) {
  await database.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
  await database.insert(oauthClient).values({ id: randomUUID(), clientId, redirectUris: ['https://app.example/callback'] })
}

/** A credential of each kind that may create projects, as a request sees it, and the ways to take that back. */
const kinds = {
  token: async (database: DatabaseTransaction) => {
    const { id, secret } = (await createToken(database, ownerId, {
      name: 'Agent', expiresAt: new Date(Date.now() + 86_400_000), projects: [], canCreateProjects: true
    }))!
    const change = (values: Partial<typeof personalAccessToken.$inferInsert>) => database.update(personalAccessToken).set(values).where(eq(personalAccessToken.id, id))
    return {
      lookup: () => lookupToken(database, secret),
      revoke: () => revokeToken(database, ownerId, id),
      forbid: () => change({ canCreateProjects: false }),
      expire: () => change({ expiresAt: new Date(0) })
    }
  },
  app: async (database: DatabaseTransaction) => {
    await saveConnectedApp(database, ownerId, clientId, [], true)
    const lookup = () => lookupConnectedApp(database, ownerId, clientId, Math.floor(Date.now() / 1000))
    const { id } = (await lookup())!
    return {
      lookup,
      revoke: () => revokeConnectedApp(database, ownerId, id),
      forbid: () => saveConnectedApp(database, ownerId, clientId, [], false)
    }
  }
}

test.each(['token', 'app'] as const)('a project that a credential creates is added to it with read and write: %s', async kind => inRollbackTransaction(async (database) => {
  await seed(database)
  const { lookup } = await kinds[kind](database)
  const prefix = uniquePrefix()
  const created = await createProject(database, ownerId, { name: 'New', prefix }, await lookup())
  expect((await lookup())!.projects).toEqual([{ projectId: created.id, prefix, read: true, write: true }])

  // A project the person creates is not.
  await createProject(database, ownerId, { name: 'By hand', prefix: uniquePrefix() })
  expect((await lookup())!.projects).toHaveLength(1)
}))

test.each([
  ['token', 'revoke'], ['token', 'forbid'], ['token', 'expire'], ['app', 'revoke'], ['app', 'forbid']
] as const)('nothing is created when the permission ends during the request: %s, %s', async (kind, end) => inRollbackTransaction(async (database) => {
  await seed(database)
  const credential = await kinds[kind](database)
  const seen = (await credential.lookup())!
  await (credential as Record<string, () => Promise<unknown>>)[end]!()
  await expect(createProject(database, ownerId, { name: 'New', prefix: uniquePrefix() }, seen)).rejects.toThrow('Forbidden')
  expect(await database.$count(project, eq(project.ownerId, ownerId))).toBe(0)
}))
