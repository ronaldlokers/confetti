import { getRouterParam, type RequestEvent } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { AdminError, requireAdmin, setAdmin } from '#server/services/admin/administrators'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'

const errors = {
  forbidden: [403, 'Forbidden'],
  not_found: [404, 'User not found'],
  last_admin: [409, 'The last administrator cannot lose the role']
} as const

async function asApiError<T>(work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    if (error instanceof AdminError) throw apiError(errors[error.reason][0], errors[error.reason][1])
    throw error
  }
}

/** A browser session of an administrator: an API token never administers the installation. */
export async function requireAdminUser(event: RequestEvent) {
  const actor = await requireUser(event, 'session')
  await asApiError(() => requireAdmin(useDatabase(), actor.id))
  return actor
}

export async function setAdminRoute(event: RequestEvent, granted: boolean) {
  const actor = await requireUser(event, 'session')
  // setAdmin checks the actor itself, under a lock.
  await asApiError(() => setAdmin(useDatabase(), actor.id, getRouterParam(event, 'id')!, granted))
  event.res.status = 204
}
