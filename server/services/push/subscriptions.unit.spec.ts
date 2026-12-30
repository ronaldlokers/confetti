import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { pushSubscription } from '#server/database/schema/push'
import { deviceName, pushSubscriptionSchema } from '#shared/contracts/push'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { listSubscriptions, removeSubscription, saveSubscription, vapidKeys } from './subscriptions'

const keys = { p256dh: 'p256dh', auth: 'auth' }
const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'

async function person(tx: DatabaseTransaction) {
  const id = randomUUID()
  await tx.insert(user).values({ id, name: 'Person', email: `${id}@example.com` })
  return id
}

test('a browser that another person turns on moves to that person', () => inRollbackTransaction(async (tx) => {
  const [first, second] = [await person(tx), await person(tx)]
  const endpoint = 'https://push.example.com/abc'
  await saveSubscription(tx, first, { endpoint, keys }, firefox)
  await saveSubscription(tx, second, { endpoint, keys }, firefox)
  expect(await listSubscriptions(tx, first)).toEqual([])
  expect(await listSubscriptions(tx, second)).toMatchObject([{ endpoint, name: 'Firefox on Linux', lastNotifiedAt: null }])
}))

test('only your own device can be removed', () => inRollbackTransaction(async (tx) => {
  const [owner, other] = [await person(tx), await person(tx)]
  await saveSubscription(tx, owner, { endpoint: 'https://push.example.com/abc', keys }, firefox)
  const [device] = await listSubscriptions(tx, owner)
  expect(await removeSubscription(tx, other, device!.id)).toBe(false)
  expect(await listSubscriptions(tx, owner)).toHaveLength(1)
  expect(await removeSubscription(tx, owner, device!.id)).toBe(true)
  expect(await listSubscriptions(tx, owner)).toEqual([])
}))

test('a person keeps the 20 newest devices', () => inRollbackTransaction(async (tx) => {
  const owner = await person(tx)
  const save = (number: number) => saveSubscription(tx, owner, { endpoint: `https://push.example.com/${number}`, keys }, firefox)
  await save(0)
  await tx.update(pushSubscription).set({ createdAt: new Date('2020-01-01') }).where(eq(pushSubscription.userId, owner))
  for (let number = 1; number <= 20; number++) await save(number)
  const kept = (await listSubscriptions(tx, owner)).map(device => device.endpoint)
  expect(kept).toHaveLength(20)
  expect(kept).not.toContain('https://push.example.com/0')
}))

test('the server keys are made once', () => inRollbackTransaction(async (tx) => {
  const first = await vapidKeys(tx)
  expect(first.publicKey.length).toBeGreaterThan(80)
  expect(await vapidKeys(tx)).toEqual(first)
}))

test.each([
  'http://push.example.com/a', 'https://localhost/a', 'https://127.0.0.1/a', 'https://2130706433/a',
  'https://[::1]/a', 'https://intranet/a', 'https://app.localhost./a'
])('the endpoint %s is refused', (endpoint) => {
  expect(pushSubscriptionSchema.safeParse({ endpoint, keys }).success).toBe(false)
})

test('a push service endpoint is accepted', () => {
  expect(pushSubscriptionSchema.safeParse({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys }).success).toBe(true)
})

test.each([
  [firefox, 'Firefox on Linux'],
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0', 'Edge on Windows'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', 'Confetti app on iPhone'],
  ['Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36', 'Chrome on Android'],
  ['', 'Browser']
])('names %s %s', (userAgent, name) => {
  expect(deviceName(userAgent)).toBe(name)
})
