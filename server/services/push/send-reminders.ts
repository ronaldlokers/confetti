import { and, eq, exists, isNotNull, isNull, lt, lte, ne, or, sql } from 'drizzle-orm'
import { env } from 'node:process'
import { sendNotification, WebPushError } from 'web-push'

import type { Database } from '#server/database'
import { card } from '#server/database/schema/card'
import { cardReminder } from '#server/database/schema/card-reminder'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { pushDelivery, pushSubscription } from '#server/database/schema/push'
import { remindsPerson } from '#server/services/cards/card-reminders'
import { vapidKeys } from './subscriptions'

export type PushPayload = { title: string, body: string, url: string, tag: string }

export type PushSend = (
  to: { endpoint: string, p256dh: string, auth: string },
  payload: PushPayload,
  keys: { publicKey: string, privateKey: string }
) => Promise<'sent' | 'gone' | 'failed'>

const GIVE_UP_AFTER = 24 * 60 * 60_000
const BODY_LENGTH = 200
// Each send holds a database connection, so only a few at once.
const AT_ONCE = 5

const webPushSend: PushSend = async ({ endpoint, p256dh, auth }, payload, keys) => {
  // Push services want a way to reach the sender; without an https address there is only a placeholder.
  const subject = env.CONFETTI_URL?.startsWith('https:') ? env.CONFETTI_URL : 'mailto:confetti@localhost'
  try {
    await sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(payload), {
      vapidDetails: { subject, ...keys },
      TTL: GIVE_UP_AFTER / 1000,
      timeout: 10_000
    })
    return 'sent'
  } catch (error) {
    if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410)) return 'gone'
    console.warn(`Push notification failed, trying again in a minute: ${error instanceof Error ? error.message : error}`)
    return 'failed'
  }
}

// The reminder's card, for the person a subscription belongs to, when the reminder still reaches them.
const reachable = and(
  isNull(card.archivedAt),
  isNull(project.archivedAt),
  remindsPerson(pushSubscription.userId)
)

function shorten(note: string) {
  const characters = Array.from(note)
  return characters.length > BODY_LENGTH ? `${characters.slice(0, BODY_LENGTH - 1).join('')}…` : note
}

/** Turns the reminders that came due into one delivery per device, and drops the deliveries that no longer apply. */
async function queue(database: Pick<Database, 'transaction'>, now: Date) {
  const tooLate = new Date(now.getTime() - GIVE_UP_AFTER)
  await database.transaction(async (tx) => {
    // Claims the occurrence: a copy running at the same time waits for this row and then skips it.
    const claimed = await tx.update(cardReminder)
      .set({ pushedFor: sql`${cardReminder.dueAt}` })
      .where(and(
        isNull(cardReminder.completedAt),
        isNotNull(cardReminder.dueAt),
        lte(cardReminder.dueAt, now),
        sql`${cardReminder.pushedFor} is distinct from ${cardReminder.dueAt}`
      ))
      .returning({ id: cardReminder.id, dueAt: cardReminder.dueAt })

    for (const { id, dueAt } of claimed) {
      const devices = await tx.select({ id: pushSubscription.id }).from(cardReminder)
        .innerJoin(card, eq(cardReminder.cardId, card.id))
        .innerJoin(project, eq(card.projectId, project.id))
        .innerJoin(projectMember, eq(projectMember.projectId, project.id))
        .innerJoin(pushSubscription, eq(pushSubscription.userId, projectMember.userId))
        .where(and(eq(cardReminder.id, id), reachable))
      if (!devices.length) continue
      await tx.insert(pushDelivery)
        .values(devices.map(device => ({ reminderId: id, subscriptionId: device.id, dueAt: dueAt! })))
        .onConflictDoUpdate({ target: [pushDelivery.reminderId, pushDelivery.subscriptionId], set: { dueAt: dueAt! } })
    }

    // Snoozed, moved, completed or too old.
    await tx.delete(pushDelivery).where(or(
      lt(pushDelivery.dueAt, tooLate),
      exists(tx.select({ one: sql`1` }).from(cardReminder).where(and(
        eq(cardReminder.id, pushDelivery.reminderId),
        or(isNotNull(cardReminder.completedAt), isNull(cardReminder.dueAt), ne(cardReminder.dueAt, pushDelivery.dueAt))
      )))
    ))
  })
}

/** One delivery, locked while it is sent so that no other copy sends it too. A failed one stays for the next run. */
function deliver(database: Pick<Database, 'transaction'>, id: string, send: PushSend, keys: Parameters<PushSend>[2], now: Date) {
  return database.transaction(async (tx) => {
    const [found] = await tx
      .select({
        reminderId: cardReminder.id,
        note: cardReminder.note,
        title: card.title,
        prefix: project.prefix,
        number: card.number,
        subscriptionId: pushSubscription.id,
        endpoint: pushSubscription.endpoint,
        p256dh: pushSubscription.p256dh,
        auth: pushSubscription.auth
      })
      .from(pushDelivery)
      .innerJoin(pushSubscription, eq(pushDelivery.subscriptionId, pushSubscription.id))
      .innerJoin(cardReminder, eq(pushDelivery.reminderId, cardReminder.id))
      .innerJoin(card, eq(cardReminder.cardId, card.id))
      .innerJoin(project, eq(card.projectId, project.id))
      .innerJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, pushSubscription.userId)))
      .where(and(eq(pushDelivery.id, id), reachable))
      .for('update', { of: pushDelivery, skipLocked: true })
    if (!found) return

    const result = await send(found, {
      title: found.title,
      body: shorten(found.note ?? ''),
      url: `/cards/${found.prefix}-${found.number}`,
      tag: found.reminderId
    }, keys)
    if (result === 'gone') await tx.delete(pushSubscription).where(eq(pushSubscription.id, found.subscriptionId))
    if (result !== 'sent') return
    await tx.delete(pushDelivery).where(eq(pushDelivery.id, id))
    await tx.update(pushSubscription).set({ lastNotifiedAt: now }).where(eq(pushSubscription.id, found.subscriptionId))
  })
}

export async function sendDueReminders(database: Pick<Database, 'select' | 'insert' | 'transaction'>, send: PushSend = webPushSend, now = new Date()) {
  await queue(database, now)
  const waiting = await database.select({ id: pushDelivery.id }).from(pushDelivery)
  if (!waiting.length) return
  const keys = await vapidKeys(database)
  for (let start = 0; start < waiting.length; start += AT_ONCE) {
    const results = await Promise.allSettled(waiting.slice(start, start + AT_ONCE).map(({ id }) => deliver(database, id, send, keys, now)))
    for (const result of results) {
      if (result.status === 'rejected') console.error('Push notification delivery failed:', result.reason)
    }
  }
}
