import { createHash, randomBytes } from 'node:crypto'

import { and, asc, desc, eq, gt, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'

import type { Database } from '#server/database'
import { personalAccessToken, tokenProject } from '#server/database/schema/personal-access-token'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { isProjectMember } from '#server/services/projects/project-access'
import { tokenCapabilities } from '#shared/constants/project'
import { createTokenSchema } from '#shared/contracts/token'

const tokenHash = (secret: string) => createHash('sha256').update(secret).digest('hex')

export async function createToken(database: Pick<Database, 'transaction'>, ownerId: string, input: z.input<typeof createTokenSchema>) {
  const { name, expiresAt, projects, canCreateProjects } = createTokenSchema.parse(input)
  return database.transaction(async (transaction) => {
    const joined = await transaction.select({ id: project.id }).from(project)
      .where(and(isProjectMember(ownerId), inArray(project.id, projects.map(scope => scope.projectId))))
      .for('share', { of: project })
    if (joined.length !== projects.length) return undefined

    const secret = `cft_${randomBytes(32).toString('base64url')}`
    const [token] = await transaction.insert(personalAccessToken)
      .values({ ownerId, name, expiresAt, prefix: secret.slice(0, 12), tokenHash: tokenHash(secret), canCreateProjects })
      .returning({ id: personalAccessToken.id })
    if (!token) throw new Error('Token was not returned after creation')

    if (projects.length) await transaction.insert(tokenProject).values(projects.map(scope => ({ tokenId: token.id, ...scope })))
    return { id: token.id, secret }
  })
}

export async function lookupToken(database: Pick<Database, 'select' | 'update'>, secret: string) {
  if (!/^cft_[A-Za-z0-9_-]{43}$/.test(secret)) return undefined

  const [token] = await database.select({
    id: personalAccessToken.id,
    ownerId: personalAccessToken.ownerId,
    canCreateProjects: personalAccessToken.canCreateProjects,
    lastUsedAt: personalAccessToken.lastUsedAt
  }).from(personalAccessToken)
    .where(and(
      eq(personalAccessToken.tokenHash, tokenHash(secret)),
      isNull(personalAccessToken.revokedAt),
      gt(personalAccessToken.expiresAt, new Date())
    ))
  if (!token) return undefined

  // The role is read on every request, so a changed role or lost access applies at once.
  const rows = await database.select({
    prefix: project.prefix, projectId: tokenProject.projectId, read: tokenProject.read, write: tokenProject.write, role: projectMember.role
  }).from(tokenProject)
    .innerJoin(project, eq(project.id, tokenProject.projectId))
    .innerJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, token.ownerId)))
    .where(eq(tokenProject.tokenId, token.id))

  // The list shows minute precision. Avoid writing on every request from a busy integration.
  const now = new Date()
  if (!token.lastUsedAt || now.getTime() - token.lastUsedAt.getTime() >= 60_000) {
    await database.update(personalAccessToken).set({ lastUsedAt: now }).where(eq(personalAccessToken.id, token.id))
  }
  return {
    id: token.id,
    kind: 'token' as 'token' | 'app',
    ownerId: token.ownerId,
    canCreateProjects: token.canCreateProjects,
    projects: rows.map(({ role, ...scope }) => ({ ...scope, ...tokenCapabilities(scope, role) }))
  }
}

/** Who a request without a session acts for, and what it may do in each project. */
export type ApiToken = NonNullable<Awaited<ReturnType<typeof lookupToken>>>

export async function revokeToken(database: Pick<Database, 'update'>, ownerId: string, tokenId: string) {
  const id = z.uuid().parse(tokenId)
  const [revoked] = await database.update(personalAccessToken).set({ revokedAt: new Date() })
    .where(and(eq(personalAccessToken.id, id), eq(personalAccessToken.ownerId, ownerId), isNull(personalAccessToken.revokedAt)))
    .returning({ id: personalAccessToken.id })
  return revoked
}

export async function listTokens(database: Pick<Database, 'select'>, ownerId: string) {
  const tokens = await database.select({
    id: personalAccessToken.id,
    name: personalAccessToken.name,
    prefix: personalAccessToken.prefix,
    createdAt: personalAccessToken.createdAt,
    expiresAt: personalAccessToken.expiresAt,
    lastUsedAt: personalAccessToken.lastUsedAt,
    revokedAt: personalAccessToken.revokedAt,
    canCreateProjects: personalAccessToken.canCreateProjects
  }).from(personalAccessToken).where(eq(personalAccessToken.ownerId, ownerId))
    .orderBy(desc(personalAccessToken.createdAt))
  if (!tokens.length) return []

  const scopes = await database.select({
    tokenId: tokenProject.tokenId,
    projectId: project.id,
    name: project.name,
    prefix: project.prefix,
    read: tokenProject.read,
    write: tokenProject.write,
    role: projectMember.role
  }).from(tokenProject).innerJoin(project, eq(project.id, tokenProject.projectId))
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, ownerId)))
    .where(inArray(tokenProject.tokenId, tokens.map(token => token.id)))
    .orderBy(asc(project.name))

  // `read` and `write` are what was chosen; `access` is what the token can do now. A project the person left shows only its prefix.
  return tokens.map(token => ({
    ...token,
    projects: scopes.filter(scope => scope.tokenId === token.id).map(({ tokenId: _, ...scope }) => ({
      ...scope, name: scope.role ? scope.name : scope.prefix, access: tokenCapabilities(scope, scope.role)
    }))
  }))
}
