import { createHash } from 'node:crypto'

import { and, eq, lt, sql } from 'drizzle-orm'
import type { RequestEvent } from 'nuxt/server'

import { useDatabase, type Database } from '#server/database'
import { idempotencyKey } from '#server/database/schema/idempotency-key'
import { requireProjectRole } from '#server/services/projects/project-access'
import { apiError } from '#server/utils/api-error'

export const idempotencyKeyPattern = /^[\x21-\x7E]{1,255}$/

/**
 * Runs `create`, at most once per Idempotency-Key of this person or agent. A retry with the same path and input gets the
 * stored response, as long as the caller may still write to the project; another request with the key answers 409.
 * The key is stored in the transaction that creates the item, so a refused request leaves it unused, and a second
 * request with the key waits for the first. `create` has to use the database it is given.
 */
export async function createOnce<T>(
  event: RequestEvent,
  userId: string,
  target: { id: string } | { prefix: string },
  input: unknown,
  create: (database: Pick<Database, 'select' | 'transaction'>) => Promise<T>
): Promise<T> {
  const database = useDatabase()
  const key = event.req.headers.get('idempotency-key')
  if (key === null) return create(database)
  if (!idempotencyKeyPattern.test(key)) throw apiError(400, 'Idempotency-Key must be 1 to 255 ASCII characters without spaces')

  const requestHash = createHash('sha256').update(JSON.stringify([event.url.pathname, input])).digest('hex')
  await database.delete(idempotencyKey).where(lt(idempotencyKey.createdAt, sql`now() - interval '24 hours'`))

  return database.transaction(async (transaction) => {
    // The update changes nothing: it makes a taken key return its row, after waiting for a request that is still running.
    const [stored] = await transaction.insert(idempotencyKey)
      .values({ userId, key, requestHash })
      .onConflictDoUpdate({ target: [idempotencyKey.userId, idempotencyKey.key], set: { key } })
      .returning()

    if (stored!.response !== null) {
      // First, because another request may name a project that does not exist.
      if (stored!.requestHash !== requestHash) throw apiError(409, 'This Idempotency-Key was used for another request')
      if (!await requireProjectRole(transaction, userId, target, 'member')) {
        throw apiError(404, event.url.pathname.startsWith('/api/v1/cards/') ? 'Card not found' : 'Project not found')
      }
      return stored!.response as T
    }

    const response = await create(transaction)
    await transaction.update(idempotencyKey).set({ response })
      .where(and(eq(idempotencyKey.userId, userId), eq(idempotencyKey.key, key)))
    return response
  })
}
