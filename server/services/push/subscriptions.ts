import { and, asc, desc, eq, ne, notInArray } from 'drizzle-orm'
import { generateVAPIDKeys } from 'web-push'

import type { Database } from '#server/database'
import { pushKey, pushSubscription } from '#server/database/schema/push'
import { deviceName, type PushDevice, type PushSubscriptionInput } from '#shared/contracts/push'

/** The server's key pair, made the first time it is asked for. */
export async function vapidKeys(database: Pick<Database, 'select' | 'insert'>) {
  const read = () => database.select({ publicKey: pushKey.publicKey, privateKey: pushKey.privateKey }).from(pushKey)
  const [existing] = await read()
  if (existing) return existing
  // Another copy may be making them too: whoever is first wins.
  await database.insert(pushKey).values(generateVAPIDKeys()).onConflictDoNothing()
  const [made] = await read()
  return made!
}

// Every device is a request per reminder, to an address the person chose.
const MOST_DEVICES = 20

/** A browser has one subscription: turning it on as another person moves it to that person. */
export async function saveSubscription(database: Pick<Database, 'select' | 'insert' | 'delete'>, userId: string, { endpoint, keys }: PushSubscriptionInput, userAgent: string) {
  const values = { userId, endpoint, ...keys, name: deviceName(userAgent) }
  await database.insert(pushSubscription).values(values).onConflictDoUpdate({
    target: pushSubscription.endpoint,
    set: values
  })
  const others = and(eq(pushSubscription.userId, userId), ne(pushSubscription.endpoint, endpoint))
  const newest = database.select({ id: pushSubscription.id }).from(pushSubscription).where(others)
    .orderBy(desc(pushSubscription.createdAt), desc(pushSubscription.id)).limit(MOST_DEVICES - 1)
  await database.delete(pushSubscription).where(and(others, notInArray(pushSubscription.id, newest)))
}

export async function listSubscriptions(database: Pick<Database, 'select'>, userId: string): Promise<PushDevice[]> {
  const rows = await database.select().from(pushSubscription)
    .where(eq(pushSubscription.userId, userId))
    .orderBy(asc(pushSubscription.createdAt), asc(pushSubscription.id))
  return rows.map(({ id, name, endpoint, createdAt, lastNotifiedAt }) =>
    ({ id, name, endpoint, createdAt: createdAt.toISOString(), lastNotifiedAt: lastNotifiedAt?.toISOString() ?? null }))
}

export async function removeSubscription(database: Pick<Database, 'delete'>, userId: string, id: string) {
  const removed = await database.delete(pushSubscription)
    .where(and(eq(pushSubscription.id, id), eq(pushSubscription.userId, userId)))
    .returning({ id: pushSubscription.id })
  return removed.length > 0
}
