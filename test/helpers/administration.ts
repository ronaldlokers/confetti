import { eq } from 'drizzle-orm'
import { afterAll, beforeAll } from 'vitest'

import { user } from '#server/database/schema/auth'
import { database } from '~~/test/helpers/database'

/**
 * Files that decide who is an administrator take turns, because they share one database and one of them needs to be
 * the last administrator. Call it at the top of such a file. The wait is for the other files, so it has its own limit.
 */
export function reserveAdministration() {
  let release = () => {}
  beforeAll(async () => {
    const client = await database.$client.connect()
    await client.query(`select pg_advisory_lock(hashtext('confetti:administration'))`)
    // Closing the connection gives up the lock.
    release = () => client.release(true)
  }, 180_000)
  afterAll(() => release())
}

export async function setAdministrator(userId: string, isAdmin: boolean) {
  await database.update(user).set({ isAdmin }).where(eq(user.id, userId))
}
