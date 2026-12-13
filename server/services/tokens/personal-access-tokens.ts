import { createHash, randomBytes } from 'node:crypto'

import { and, eq, gt, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'

import type { Database } from '#server/database'
import { personalAccessToken, tokenProject } from '#server/database/schema/personal-access-token'
import { project } from '#server/database/schema/project'

const createTokenSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  expiresAt: z.date().refine(date => date.getTime() > Date.now(), 'Expiry must be in the future'),
  projects: z.array(z.strictObject({
    projectId: z.uuid().toLowerCase(),
    read: z.boolean(),
    write: z.boolean()
  }).refine(scope => scope.read || scope.write, 'Choose at least one capability')).min(1)
    .refine(scopes => new Set(scopes.map(scope => scope.projectId)).size === scopes.length, 'Duplicate project')
})

const tokenHash = (secret: string) => createHash('sha256').update(secret).digest('hex')

export async function createToken(database: Pick<Database, 'transaction'>, ownerId: string, input: z.input<typeof createTokenSchema>) {
  const { name, expiresAt, projects } = createTokenSchema.parse(input)
  return database.transaction(async (transaction) => {
    const owned = await transaction.select({ id: project.id }).from(project)
      .where(and(eq(project.ownerId, ownerId), inArray(project.id, projects.map(scope => scope.projectId))))
      .for('share')
    if (owned.length !== projects.length) return undefined

    const secret = `cft_${randomBytes(32).toString('base64url')}`
    const [token] = await transaction.insert(personalAccessToken)
      .values({ ownerId, name, expiresAt, tokenHash: tokenHash(secret) })
      .returning({ id: personalAccessToken.id })
    if (!token) throw new Error('Token was not returned after creation')

    await transaction.insert(tokenProject).values(projects.map(scope => ({ tokenId: token.id, ...scope })))
    return { id: token.id, secret }
  })
}

export async function lookupToken(database: Pick<Database, 'select'>, secret: string) {
  if (!/^cft_[A-Za-z0-9_-]{43}$/.test(secret)) return undefined

  const rows = await database.select({
    id: personalAccessToken.id,
    ownerId: personalAccessToken.ownerId,
    scope: { prefix: project.prefix, projectId: tokenProject.projectId, read: tokenProject.read, write: tokenProject.write }
  }).from(personalAccessToken)
    .innerJoin(tokenProject, eq(tokenProject.tokenId, personalAccessToken.id))
    .innerJoin(project, and(eq(project.id, tokenProject.projectId), eq(project.ownerId, personalAccessToken.ownerId)))
    .where(and(
      eq(personalAccessToken.tokenHash, tokenHash(secret)),
      isNull(personalAccessToken.revokedAt),
      gt(personalAccessToken.expiresAt, new Date())
    ))

  const token = rows[0]
  if (!token) return undefined
  return { id: token.id, ownerId: token.ownerId, projects: rows.map(row => row.scope) }
}

export async function revokeToken(database: Pick<Database, 'update'>, ownerId: string, tokenId: string) {
  const id = z.uuid().parse(tokenId)
  const [revoked] = await database.update(personalAccessToken).set({ revokedAt: new Date() })
    .where(and(eq(personalAccessToken.id, id), eq(personalAccessToken.ownerId, ownerId), isNull(personalAccessToken.revokedAt)))
    .returning({ id: personalAccessToken.id })
  return revoked
}
