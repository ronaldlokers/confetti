import { and, eq, gt, isNull } from 'drizzle-orm'

import type { Database } from '#server/database'
import { connectedApp, connectedAppProject } from '#server/database/schema/connected-app'
import { personalAccessToken, tokenProject } from '#server/database/schema/personal-access-token'
import type { ApiToken } from './personal-access-tokens'

export type Credential = Pick<ApiToken, 'id' | 'kind'>

/** Whether the credential may still create projects. The lock makes a revoke or a changed choice wait for this transaction. */
export async function holdCreatePermission(transaction: Pick<Database, 'select'>, { id, kind }: Credential) {
  const [held] = kind === 'token'
    ? await transaction.select({ id: personalAccessToken.id }).from(personalAccessToken)
        .where(and(
          eq(personalAccessToken.id, id),
          eq(personalAccessToken.canCreateProjects, true),
          isNull(personalAccessToken.revokedAt),
          gt(personalAccessToken.expiresAt, new Date())
        )).for('share')
    : await transaction.select({ id: connectedApp.id }).from(connectedApp)
        .where(and(eq(connectedApp.id, id), eq(connectedApp.canCreateProjects, true))).for('share')
  return held !== undefined
}

/** Gives the credential read and write access to the project it just created. */
export async function grantNewProject(transaction: Pick<Database, 'insert'>, { id, kind }: Credential, projectId: string) {
  const scope = { projectId, read: true, write: true }
  if (kind === 'token') await transaction.insert(tokenProject).values({ tokenId: id, ...scope })
  else await transaction.insert(connectedAppProject).values({ connectedAppId: id, ...scope })
}
