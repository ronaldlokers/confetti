import { fromAbsolute } from '@internationalized/date'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardReminder } from '#server/database/schema/card-reminder'
import { domainEvent } from '#server/database/schema/domain-event'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import type { ReminderRecurrence } from '#shared/constants/card'
import type { CreateReminderInput, ReminderResponse, UpdateReminderInput } from '#shared/contracts/card-reminder'
import { assertNotArchived } from './archive-card'
import type { Transaction } from './change-comment'
import { findOwnedCard } from './list-comments'
import { CardNotFoundError } from './update-card'

export class ReminderNotFoundError extends Error {
  constructor() {
    super('Reminder not found')
    this.name = 'ReminderNotFoundError'
  }
}

export class ReminderMovedError extends Error {
  constructor() {
    super('This reminder has moved since you read it')
    this.name = 'ReminderMovedError'
  }
}

export class SnoozeInPastError extends Error {
  constructor() {
    super('Snooze to a time in the future')
    this.name = 'SnoozeInPastError'
  }
}

const STEPS = {
  daily: { unit: 'days', longest: 1 },
  weekly: { unit: 'weeks', longest: 7 },
  monthly: { unit: 'months', longest: 31 }
} as const

/**
 * The first scheduled time after `after`, counted from `startsAt` in the zone's wall clock, so a daylight saving
 * change keeps the time of day and a monthly reminder on the 31st returns to the 31st after a shorter month.
 */
export function nextSlot(startsAt: Date, after: Date, recurrence: ReminderRecurrence, timeZone: string): Date {
  const { unit, longest } = STEPS[recurrence]
  const start = fromAbsolute(startsAt.getTime(), timeZone)
  // Never past the answer: skips most of the steps since a start long ago.
  for (let step = Math.max(1, Math.floor((after.getTime() - startsAt.getTime()) / (longest * 86_400_000)) - 1); ; step++) {
    const slot = start.add({ [unit]: step }).toDate()
    if (slot > after) return slot
  }
}

type Row = typeof cardReminder.$inferSelect

function toResponse(row: Row, createdBy: ReminderResponse['createdBy']): ReminderResponse {
  return {
    id: row.id,
    at: row.dueAt.toISOString(),
    timeZone: row.timeZone,
    recurrence: row.recurrence,
    note: row.note,
    createdBy,
    completedAt: row.completedAt?.toISOString() ?? null
  }
}

const selectReminders = (database: Pick<Database, 'select'>) => database
  .select({ reminder: cardReminder, createdBy: { id: user.id, name: user.name } })
  .from(cardReminder)
  .innerJoin(user, eq(cardReminder.createdById, user.id))

/** The reminders still to come, soonest first. A completed one-off reminder is only in the card's history. */
export async function listReminders(database: Pick<Database, 'select'>, actorId: string, key: string): Promise<ReminderResponse[]> {
  const found = await findOwnedCard(database, actorId, key, 'viewer')
  if (!found) throw new CardNotFoundError()
  const rows = await selectReminders(database)
    .where(and(eq(cardReminder.cardId, found.id), isNull(cardReminder.completedAt)))
    .orderBy(asc(cardReminder.dueAt), asc(cardReminder.id))
  return rows.map(row => toResponse(row.reminder, row.createdBy))
}

type CardRef = { id: string, projectId: string }

// Every write: members only, under the project lock, never on an archived project or card.
function writing<T>(database: Pick<Database, 'transaction'>, actorId: string, key: string, run: (tx: Transaction, found: CardRef) => Promise<T>) {
  return database.transaction(async (tx) => {
    const found = await findOwnedCard(tx, actorId, key, 'member')
    if (!found) throw new CardNotFoundError()
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${found.projectId}))`)
    await assertProjectNotArchived(tx, found.projectId)
    const [current] = await tx.select({ archivedAt: card.archivedAt }).from(card).where(eq(card.id, found.id))
    if (!current) throw new CardNotFoundError()
    assertNotArchived(current)
    return run(tx, found)
  })
}

async function findReminder(tx: Transaction, cardId: string, reminderId: string) {
  const [row] = await selectReminders(tx)
    .where(and(eq(cardReminder.id, reminderId), eq(cardReminder.cardId, cardId), isNull(cardReminder.completedAt)))
  if (!row) throw new ReminderNotFoundError()
  return row
}

async function record(tx: Transaction, actorId: string, key: string, found: CardRef, action: 'added' | 'edited' | 'snoozed' | 'completed' | 'deleted', row: Row) {
  await tx.insert(domainEvent).values({
    actorId,
    projectId: found.projectId,
    aggregateType: 'card',
    aggregateId: found.id,
    type: 'card.reminder.changed',
    version: 1,
    payload: { key, action, reminderId: row.id, at: row.dueAt.toISOString(), note: row.note, recurrence: row.recurrence }
  })
}

async function save(tx: Transaction, reminderId: string, changes: Partial<Row>) {
  const [row] = await tx.update(cardReminder).set(changes).where(eq(cardReminder.id, reminderId)).returning()
  return row!
}

export function createReminder(database: Pick<Database, 'transaction'>, actorId: string, key: string, input: CreateReminderInput) {
  return writing(database, actorId, key, async (tx, found) => {
    const at = new Date(input.at)
    const [row] = await tx.insert(cardReminder).values({
      cardId: found.id, createdById: actorId, startsAt: at, slotAt: at, dueAt: at,
      timeZone: input.timeZone, recurrence: input.recurrence ?? null, note: input.note ?? null
    }).returning()
    await record(tx, actorId, key, found, 'added', row!)
    const [creator] = await tx.select({ id: user.id, name: user.name }).from(user).where(eq(user.id, actorId))
    return toResponse(row!, creator!)
  })
}

export function updateReminder(database: Pick<Database, 'transaction'>, actorId: string, key: string, reminderId: string, input: UpdateReminderInput) {
  return writing(database, actorId, key, async (tx, found) => {
    const { reminder, createdBy } = await findReminder(tx, found.id, reminderId)
    // A time or recurrence that is sent back unchanged leaves the series, and a snooze, as they are.
    const at = input.at === undefined || new Date(input.at).getTime() === reminder.dueAt.getTime() ? undefined : new Date(input.at)
    const recurrence = input.recurrence === reminder.recurrence ? undefined : input.recurrence
    const note = input.note === reminder.note ? undefined : input.note
    if (at === undefined && recurrence === undefined && note === undefined) return toResponse(reminder, createdBy)
    const rescheduled = at !== undefined || recurrence !== undefined
    const row = await save(tx, reminder.id, {
      ...(note === undefined ? {} : { note }),
      ...(recurrence === undefined ? {} : { recurrence, startsAt: reminder.slotAt }),
      ...(at === undefined ? {} : { startsAt: at, slotAt: at, dueAt: at }),
      // The zone belongs to whoever set the schedule: editing the note leaves it.
      ...(rescheduled && input.timeZone ? { timeZone: input.timeZone } : {})
    })
    await record(tx, actorId, key, found, 'edited', row)
    return toResponse(row, createdBy)
  })
}

/** Moves only the current occurrence: the ones after it stay on schedule. */
export function snoozeReminder(database: Pick<Database, 'transaction'>, actorId: string, key: string, reminderId: string, until: string, now = new Date()) {
  return writing(database, actorId, key, async (tx, found) => {
    const { reminder, createdBy } = await findReminder(tx, found.id, reminderId)
    if (new Date(until) <= now) throw new SnoozeInPastError()
    const row = await save(tx, reminder.id, { dueAt: new Date(until) })
    await record(tx, actorId, key, found, 'snoozed', row)
    return toResponse(row, createdBy)
  })
}

/**
 * A recurring reminder moves to its next scheduled time after now, skipping the missed ones. `at` is the time the
 * caller saw, so two people completing the same occurrence do not skip the one after it.
 */
export function completeReminder(database: Pick<Database, 'transaction'>, actorId: string, key: string, reminderId: string, at: string, now = new Date()) {
  return writing(database, actorId, key, async (tx, found) => {
    const { reminder, createdBy } = await findReminder(tx, found.id, reminderId)
    if (new Date(at).getTime() !== reminder.dueAt.getTime()) throw new ReminderMovedError()
    const next = reminder.recurrence
      && nextSlot(reminder.startsAt, reminder.slotAt > now ? reminder.slotAt : now, reminder.recurrence, reminder.timeZone)
    const row = await save(tx, reminder.id, next ? { slotAt: next, dueAt: next } : { completedAt: now })
    // The history names the occurrence that was completed, not the next one.
    await record(tx, actorId, key, found, 'completed', reminder)
    return toResponse(row, createdBy)
  })
}

export function deleteReminder(database: Pick<Database, 'transaction'>, actorId: string, key: string, reminderId: string) {
  return writing(database, actorId, key, async (tx, found) => {
    const { reminder } = await findReminder(tx, found.id, reminderId)
    await tx.delete(cardReminder).where(eq(cardReminder.id, reminder.id))
    await record(tx, actorId, key, found, 'deleted', reminder)
  })
}
