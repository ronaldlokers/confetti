import { and, asc, eq } from 'drizzle-orm'
import { generateVAPIDKeys } from 'web-push'

import type { Database } from '#server/database'
import { pushKey, pushSubscription } from '#server/database/schema/push'
import type { PushDevice, PushSubscriptionInput } from '#shared/contracts/push'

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

export function deviceName(userAgent: string) {
  const find = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(userAgent))?.[1]
  const browser = find([[/Edg(e|A|iOS)?\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]) ?? 'Browser'
  const system = find([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'macOS'], [/CrOS/, 'ChromeOS'], [/Linux/, 'Linux']])
  return system ? `${browser} on ${system}` : browser
}

/** A browser has one subscription: turning it on as another person moves it to that person. */
export async function saveSubscription(database: Pick<Database, 'insert'>, userId: string, { endpoint, keys }: PushSubscriptionInput, userAgent: string) {
  const values = { userId, endpoint, ...keys, name: deviceName(userAgent) }
  await database.insert(pushSubscription).values(values).onConflictDoUpdate({
    target: pushSubscription.endpoint,
    set: values
  })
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
