import { and, eq } from 'drizzle-orm'
import { getRouterParam, type RequestEvent } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import { apiError } from '#server/utils/api-error'
import type { ApiToken } from '#server/services/tokens/personal-access-tokens'
import { cardKeySchema } from '#shared/contracts/card'
import { projectResponseSchema } from '#shared/contracts/project'
import { auth } from '~~/lib/auth'

declare module 'nuxt/schema' {
  interface RequestEventContext {
    apiToken?: ApiToken
    /** The caller of /mcp signed in with OAuth, so its credential means nothing to the REST API. */
    signedInWithOAuth?: boolean
  }
}

interface User { id: string, readableProjectIds?: string[], readablePrefixes?: string[], writableProjectIds?: string[] }

async function requireProjectAccess(event: RequestEvent, token: ApiToken) {
  // Nested section routes also have a key. The project id always takes precedence.
  const id = getRouterParam(event, 'id')?.toLowerCase()
  const rawKey = getRouterParam(event, 'key')
  const key = cardKeySchema.safeParse(rawKey)
  const prefix = key.success ? key.data.split('-')[0] : undefined
  const scope = token.projects.find(project => id !== undefined
    ? project.projectId === id
    : project.prefix === prefix)

  // Hide foreign projects just as the session services do. Only a project the person is in can be out of scope.
  if (!scope) {
    if (id !== undefined && !projectResponseSchema.shape.id.safeParse(id).success) throw apiError(404, 'Project not found')
    const target = id !== undefined ? eq(project.id, id) : prefix && eq(project.prefix, prefix)
    if (!target) {
      if (rawKey !== undefined) throw apiError(404, 'Card not found')
      throw apiError(403, 'Forbidden')
    }
    const [joined] = await useDatabase().select({ id: project.id }).from(project)
      .where(and(isProjectMember(token.ownerId), target))
    if (!joined) throw apiError(404, id !== undefined ? 'Project not found' : 'Card not found')
  }
  const capability = ['GET', 'HEAD'].includes(event.req.method) ? 'read' : 'write'
  if (!scope?.[capability]) {
    throw apiError(403, 'Forbidden')
  }
}

/** With 'session' an API token is refused, so it is always the person themselves. */
export async function requireUser(event: RequestEvent, resource: 'session'): Promise<{ id: string, name: string }>
export async function requireUser(event: RequestEvent, resource?: 'account' | 'session'): Promise<User>
/** For an API token, also the projects it may read and write, for services that reach past the route's project. */
export async function requireUser(event: RequestEvent, resource?: 'account' | 'session'): Promise<User> {
  const token = event.context.apiToken
  if (token) {
    if (resource === 'session') throw apiError(403, 'Forbidden')
    // Not about one project: the caller limits itself to these.
    if (resource === 'account') {
      return {
        id: token.ownerId,
        readableProjectIds: token.projects.filter(scope => scope.read).map(scope => scope.projectId),
        writableProjectIds: token.projects.filter(scope => scope.write).map(scope => scope.projectId)
      }
    }
    await requireProjectAccess(event, token)
    return {
      id: token.ownerId,
      readableProjectIds: token.projects.filter(scope => scope.read).map(scope => scope.projectId),
      readablePrefixes: token.projects.filter(scope => scope.read).map(scope => scope.prefix),
      writableProjectIds: token.projects.filter(scope => scope.write).map(scope => scope.projectId)
    }
  }

  const session = await auth.api.getSession({ headers: event.req.headers })
  if (!session?.user) throw apiError(401, 'Unauthorized')
  return session.user
}
