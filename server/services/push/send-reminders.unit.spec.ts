import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { expect, test, vi } from 'vitest'

import { user } from '#server/database/schema/auth'
import { cardAssignee } from '#server/database/schema/card-assignee'
import { card } from '#server/database/schema/card'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { pushKey } from '#server/database/schema/push'
import { setCardArchived } from '#server/services/cards/archive-card'
import { completeReminder, createReminder, snoozeReminder } from '#server/services/cards/card-reminders'
import { createCard } from '#server/services/cards/create-card'
import { createDefaultSections } from '#server/services/projects/sections'
import { database, inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { sendDueReminders, type PushSend } from './send-reminders'
import { listSubscriptions, removeSubscription, saveSubscription } from './subscriptions'

const due = new Date('2030-05-01T09:00:00Z')
const after = (milliseconds: number) => new Date(due.getTime() + milliseconds)
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const keys = { p256dh: 'p256dh', auth: 'auth' }
const sender = (result: 'sent' | 'gone' | 'failed' = 'sent') => vi.fn<PushSend>(async () => result)

async function setup(tx: DatabaseTransaction, note: string | null = 'Order cake') {
  const owner = randomUUID()
  await tx.insert(user).values({ id: owner, name: 'Owner', email: `${owner}@example.com` })
  const [created] = await tx.insert(project).values({ ownerId: owner, name: 'Push', prefix: `P${owner.slice(0, 3).toUpperCase()}` }).returning()
  await syncProjectOwners(tx)
  await createDefaultSections(tx, created!.id)
  const made = await createCard(tx, owner, created!.id, { title: 'Party', description: null, backlogSection: 'ready' })
  const reminder = await createReminder(tx, owner, made.key, { at: due.toISOString(), timeZone: 'UTC', note })
  await saveSubscription(tx, owner, { endpoint: `https://push.example.com/${owner}`, keys }, '')
  return { owner, projectId: created!.id, cardId: made.id, key: made.key, reminderId: reminder.id }
}

async function member(tx: DatabaseTransaction, projectId: string) {
  const id = randomUUID()
  await tx.insert(user).values({ id, name: 'Member', email: `${id}@example.com` })
  await tx.insert(projectMember).values({ projectId, userId: id, role: 'member' })
  await saveSubscription(tx, id, { endpoint: `https://push.example.com/${id}`, keys }, '')
  return id
}

const endpoints = (send: ReturnType<typeof sender>) => send.mock.calls.map(([to]) => to.endpoint)

test('a due reminder is sent once, with the card title, note and address', () => inRollbackTransaction(async (tx) => {
  const { owner, key, reminderId } = await setup(tx)
  const send = sender()
  await sendDueReminders(tx, send, after(-MINUTE))
  expect(send).not.toHaveBeenCalled()
  await sendDueReminders(tx, send, after(MINUTE))
  await sendDueReminders(tx, send, after(2 * MINUTE))
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0]![1]).toMatchObject({ title: 'Party', body: 'Order cake', url: `/cards/${key}`, tag: `${reminderId}-${due.getTime()}` })
  expect((await listSubscriptions(tx, owner))[0]!.lastNotifiedAt).toBe(after(MINUTE).toISOString())
}))

test('it goes to the assignees, and to the creator only without them', () => inRollbackTransaction(async (tx) => {
  const { projectId, cardId } = await setup(tx)
  const assignee = await member(tx, projectId)
  await tx.insert(cardAssignee).values({ projectId, cardId, userId: assignee })
  const send = sender()
  await sendDueReminders(tx, send, after(MINUTE))
  expect(endpoints(send)).toEqual([`https://push.example.com/${assignee}`])
}))

test('a snoozed reminder is sent again when the snooze ends', () => inRollbackTransaction(async (tx) => {
  const { owner, key, reminderId } = await setup(tx)
  const send = sender()
  await sendDueReminders(tx, send, after(MINUTE))
  await snoozeReminder(tx, owner, key, reminderId, after(HOUR).toISOString(), after(2 * MINUTE))
  await sendDueReminders(tx, send, after(30 * MINUTE))
  expect(send).toHaveBeenCalledTimes(1)
  await sendDueReminders(tx, send, after(HOUR))
  expect(send).toHaveBeenCalledTimes(2)
}))

test('a reminder more than 24 hours late is not sent', () => inRollbackTransaction(async (tx) => {
  await setup(tx)
  const send = sender()
  await sendDueReminders(tx, send, after(25 * HOUR))
  expect(send).not.toHaveBeenCalled()
}))

test('a failed send is tried again, until 24 hours past due', () => inRollbackTransaction(async (tx) => {
  await setup(tx)
  const send = sender('failed')
  await sendDueReminders(tx, send, after(MINUTE))
  await sendDueReminders(tx, send, after(2 * MINUTE))
  expect(send).toHaveBeenCalledTimes(2)
  await sendDueReminders(tx, send, after(25 * HOUR))
  expect(send).toHaveBeenCalledTimes(2)
}))

test('a send tells the push service to keep it only until 24 hours past due', () => inRollbackTransaction(async (tx) => {
  await setup(tx)
  const send = sender()
  await sendDueReminders(tx, send, after(23 * HOUR))
  expect(send.mock.calls[0]![3]).toBe(60 * 60)
}))

test('a device the push service no longer knows is removed', () => inRollbackTransaction(async (tx) => {
  const { owner } = await setup(tx)
  await sendDueReminders(tx, sender('gone'), after(MINUTE))
  expect(await listSubscriptions(tx, owner)).toEqual([])
}))

test.each(['completed', 'unassigned', 'archived', 'left'] as const)('a retry is not sent once the reminder is %s', change => inRollbackTransaction(async (tx) => {
  const { owner, projectId, cardId, key, reminderId } = await setup(tx)
  const assignee = await member(tx, projectId)
  await tx.insert(cardAssignee).values({ projectId, cardId, userId: assignee })
  const send = sender('failed')
  await sendDueReminders(tx, send, after(MINUTE))
  if (change === 'completed') await completeReminder(tx, owner, key, reminderId, due.toISOString())
  if (change === 'unassigned') await tx.delete(cardAssignee).where(eq(cardAssignee.userId, assignee))
  if (change === 'archived') await setCardArchived(tx, owner, key, true)
  if (change === 'left') await tx.delete(projectMember).where(eq(projectMember.userId, assignee))
  await sendDueReminders(tx, send, after(2 * MINUTE))
  expect(endpoints(send)).toEqual([`https://push.example.com/${assignee}`])
}))

test('a long note is cut without splitting an emoji', () => inRollbackTransaction(async (tx) => {
  await setup(tx, '🎉'.repeat(300))
  const send = sender()
  await sendDueReminders(tx, send, after(MINUTE))
  expect(send.mock.calls[0]![1].body).toBe(`${'🎉'.repeat(199)}…`)
}))

// What runs at the same time as a send needs committed rows and its own connections.
async function withCommittedRows(run: (made: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const made = await database.transaction(tx => setup(tx))
  try {
    await run(made)
  } finally {
    await database.transaction(async (tx) => {
      // Domain events are append-only; the replica role skips the trigger that guards them (test/e2e-cleanup.ts).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.delete(domainEvent).where(eq(domainEvent.projectId, made.projectId))
      await tx.execute(sql`set local session_replication_role = origin`)
      await tx.delete(card).where(eq(card.projectId, made.projectId))
      await tx.delete(project).where(eq(project.id, made.projectId))
      await tx.delete(user).where(eq(user.id, made.owner))
      await tx.delete(pushKey)
    })
  }
}

const slow = () => new Promise(resolve => setTimeout(resolve, 200))

test('a send that throws is kept and does not stop the others', () => withCommittedRows(async ({ owner, projectId, cardId }) => {
  const other = await database.transaction(tx => member(tx, projectId))
  try {
    await database.insert(cardAssignee).values([{ projectId, cardId, userId: owner }, { projectId, cardId, userId: other }])
    const send = vi.fn<PushSend>(async (to) => {
      if (to.endpoint.endsWith(owner)) throw new Error('Socket timeout')
      await slow()
      return 'sent'
    })
    await expect(sendDueReminders(database, send, after(MINUTE))).resolves.toBeUndefined()
    expect((await listSubscriptions(database, other))[0]!.lastNotifiedAt).toBe(after(MINUTE).toISOString())
    await sendDueReminders(database, send, after(2 * MINUTE))
    expect(endpoints(send).filter(endpoint => endpoint.endsWith(other))).toHaveLength(1)
    expect(endpoints(send).filter(endpoint => endpoint.endsWith(owner))).toHaveLength(2)
  } finally {
    await database.delete(user).where(eq(user.id, other))
  }
}))

test('two copies running at once send one notification', () => withCommittedRows(async ({ owner }) => {
  const send = vi.fn<PushSend>(async () => {
    await slow()
    return 'sent'
  })
  await Promise.all([sendDueReminders(database, send, after(MINUTE)), sendDueReminders(database, send, after(MINUTE))])
  expect(endpoints(send)).toEqual([`https://push.example.com/${owner}`])
}))

test('a reminder completed during a run reaches no further device', () => withCommittedRows(async ({ owner, key, reminderId }) => {
  // Five are sent at once, so the sixth waits for them.
  for (let extra = 0; extra < 5; extra++) await saveSubscription(database, owner, { endpoint: `https://push.example.com/${owner}/${extra}`, keys }, '')
  // Complete only once all five are sending: one that had not read its row yet would rightly be skipped.
  let allSending = () => {}
  const completed = new Promise<void>(resolve => allSending = resolve)
    .then(() => database.transaction(tx => completeReminder(tx, owner, key, reminderId, due.toISOString())))
  const send = vi.fn<PushSend>(async () => {
    if (send.mock.calls.length === 5) allSending()
    await completed
    await slow()
    return 'sent'
  })
  await sendDueReminders(database, send, after(MINUTE))
  expect(send).toHaveBeenCalledTimes(5)
}))

test.each(['sent', 'gone'] as const)('a device can be removed while a notification to it is being %s', result => withCommittedRows(async ({ owner }) => {
  const [device] = await listSubscriptions(database, owner)
  let removed: Promise<boolean> | undefined
  const send = vi.fn<PushSend>(async () => {
    removed = removeSubscription(database, owner, device!.id)
    // Reported by the assertion below, not as an unhandled rejection.
    removed.catch(() => {})
    await slow()
    return result
  })
  await sendDueReminders(database, send, after(MINUTE))
  await expect(removed).resolves.toBe(true)
}))
