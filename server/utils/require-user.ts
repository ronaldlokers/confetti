import { createError, getRouterParam, type RequestEvent } from 'nuxt/server'

import type { lookupToken } from '#server/services/tokens/personal-access-tokens'
import { cardKeySchema } from '#shared/contracts/card'
import { auth } from '~~/lib/auth'

declare module 'nuxt/schema' {
  interface RequestEventContext {
    apiToken?: Token
  }
}

type Token = NonNullable<Awaited<ReturnType<typeof lookupToken>>>

function requireProjectAccess(event: RequestEvent, token: Token) {
  // Nested section routes also have a key. The project id always takes precedence.
  const id = getRouterParam(event, 'id')
  const key = cardKeySchema.safeParse(getRouterParam(event, 'key'))
  const prefix = key.success ? key.data.split('-')[0] : undefined
  const scope = token.projects.find(project => id !== undefined
    ? project.projectId === id.toLowerCase()
    : project.prefix === prefix)
  const capability = ['GET', 'HEAD'].includes(event.req.method) ? 'read' : 'write'
  if (!scope?.[capability]) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }
}

export async function requireUser(event: RequestEvent, resource?: 'project-list'): Promise<{ id: string, readableProjectIds?: string[] }> {
  const token = event.context.apiToken
  if (token) {
    if (resource === 'project-list') {
      const readableProjectIds = token.projects.filter(scope => scope.read).map(scope => scope.projectId)
      return { id: token.ownerId, readableProjectIds }
    }
    requireProjectAccess(event, token)
    return { id: token.ownerId }
  }

  const session = await auth.api.getSession({ headers: event.req.headers })
  if (!session?.user) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  return session.user
}
