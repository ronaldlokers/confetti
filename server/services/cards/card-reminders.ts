import { fromAbsolute } from '@internationalized/date'
import { and, asc, eq, exists, inArray, isNotNull, isNull, not, or, sql } from 'drizzle-orm'
import { QueryBuilder, type AnyPgColumn } from 'drizzle-orm/pg-core'

import type { Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardAssignee } from '#server/database/schema/card-assignee'
import { cardReminder } from '#server/database/schema/card-reminder'
import { customField } from '#server/database/schema/custom-field'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { assertProjectNotArchived } from '#server/services/projects/archive-project'
import type { ReminderRecurrence } from '#shared/constants/card'
import type { CreateReminderInput, MyReminderResponse, ReminderResponse, UpdateReminderInput } from '#shared/contracts/card-reminder'
import { assertNotArchived } from './archive-card'
import type { Transaction } from './change-comment'
import { findOwnedCard } from './list-comments'
import { syncRelativeReminders } from './reminder-schedule'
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

export class ReminderDormantError extends Error {
  constructor() {
    super('This reminder has no date to follow right now')
    this.name = 'ReminderDormantError'
  }
}

export class RelativeReminderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RelativeReminderError'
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
    at: row.dueAt?.toISOString() ?? null,
    relative: row.offsetDays === null ? null : { fieldId: row.dateFieldId, days: row.offsetDays, time: row.timeOfDay! },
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

/**
 * Whether a card's reminders go to this person: it is assigned to them, or they created it and it has no assignee.
 * Takes a user id or a column of the query it is used in.
 */
export function remindsPerson(userId: string | AnyPgColumn) {
  const query = new QueryBuilder()
  const assignees = query.select({ one: sql`1` }).from(cardAssignee).where(eq(cardAssignee.cardId, card.id))
  const assigned = query.select({ one: sql`1` }).from(cardAssignee)
    .where(and(eq(cardAssignee.cardId, card.id), eq(cardAssignee.userId, userId)))
  const created = query.select({ one: sql`1` }).from(domainEvent).where(and(
    eq(domainEvent.projectId, card.projectId),
    eq(domainEvent.aggregateType, 'card'),
    eq(domainEvent.aggregateId, sql`${card.id}::text`),
    eq(domainEvent.type, 'card.created'),
    eq(domainEvent.actorId, userId)
  ))
  return or(exists(assigned), and(not(exists(assignees)), exists(created)))
}

/**
 * The reminders that go to this person, across their projects, soonest first: those of the cards they are assigned to,
 * and of the cards they created that have no assignee. `readable` and `writable` narrow it to what a token may reach.
 */
export async function listMyReminders(database: Pick<Database, 'select'>, actorId: string, readable?: string[], writable?: string[]): Promise<MyReminderResponse[]> {
  // ponytail: everything in one answer. Page it when someone has hundreds of open reminders.
  const rows = await database
    .select({
      reminder: cardReminder,
      role: projectMember.role,
      projectId: project.id,
      projectName: project.name,
      prefix: project.prefix,
      number: card.number,
      title: card.title
    })
    .from(cardReminder)
    .innerJoin(card, eq(cardReminder.cardId, card.id))
    .innerJoin(project, eq(card.projectId, project.id))
    .innerJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.userId, actorId)))
    .where(and(
      isNull(cardReminder.completedAt),
      isNotNull(cardReminder.dueAt),
      isNull(card.archivedAt),
      isNull(project.archivedAt),
      readable && inArray(project.id, readable),
      remindsPerson(actorId)
    ))
    .orderBy(asc(cardReminder.dueAt), asc(cardReminder.id))
  return rows.map(({ reminder, role, projectId, projectName, prefix, number, title }) => ({
    id: reminder.id,
    at: reminder.dueAt!.toISOString(),
    recurrence: reminder.recurrence,
    note: reminder.note,
    card: { key: `${prefix}-${number}`, title },
    project: { id: projectId, name: projectName },
    canChange: role !== 'viewer' && (!writable || writable.includes(projectId))
  }))
}

type CardRef = { id: string, projectId: string, type: string }

// Every write: members only, under the project lock, never on an archived project or card.
function writing<T>(database: Pick<Database, 'transaction'>, actorId: string, key: string, run: (tx: Transaction, found: CardRef) => Promise<T>) {
  return database.transaction(async (tx) => {
    const found = await findOwnedCard(tx, actorId, key, 'member')
    if (!found) throw new CardNotFoundError()
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${found.projectId}))`)
    await assertProjectNotArchived(tx, found.projectId)
    const [current] = await tx.select({ archivedAt: card.archivedAt, type: card.type }).from(card).where(eq(card.id, found.id))
    if (!current) throw new CardNotFoundError()
    assertNotArchived(current)
    return run(tx, { ...found, type: current.type })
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
    payload: { key, action, reminderId: row.id, at: row.dueAt?.toISOString() ?? null, note: row.note, recurrence: row.recurrence }
  })
}

async function save(tx: Transaction, reminderId: string, changes: Partial<Row>) {
  const [row] = await tx.update(cardReminder).set(changes).where(eq(cardReminder.id, reminderId)).returning()
  return row!
}

type Relative = NonNullable<CreateReminderInput['relative']>

async function assertDateField(tx: Transaction, found: CardRef, fieldId: string) {
  const [field] = await tx.select({ type: customField.type, archivedAt: customField.archivedAt }).from(customField)
    .where(and(eq(customField.id, fieldId), eq(customField.projectId, found.projectId)))
  if (found.type !== 'issue' || !field || field.archivedAt || field.type !== 'date') {
    throw new RelativeReminderError('Choose an active date field of an issue')
  }
}

const relativeColumns = (relative: Relative) => ({ dateFieldId: relative.fieldId, offsetDays: relative.days, timeOfDay: relative.time })

/** Sets the times of a relative reminder from its date and returns the row. */
async function schedule(tx: Transaction, reminderId: string) {
  await syncRelativeReminders(tx, eq(cardReminder.id, reminderId))
  const [row] = await tx.select().from(cardReminder).where(eq(cardReminder.id, reminderId))
  return row!
}

export function createReminder(database: Pick<Database, 'transaction'>, actorId: string, key: string, input: CreateReminderInput) {
  return writing(database, actorId, key, async (tx, found) => {
    const { relative } = input
    if (relative?.fieldId) await assertDateField(tx, found, relative.fieldId)
    const at = relative ? null : new Date(input.at!)
    let [row] = await tx.insert(cardReminder).values({
      cardId: found.id, createdById: actorId, startsAt: at, slotAt: at, dueAt: at,
      timeZone: input.timeZone, recurrence: input.recurrence ?? null, note: input.note ?? null,
      ...(relative ? relativeColumns(relative) : {})
    }).returning()
    if (relative) row = await schedule(tx, row!.id)
    await record(tx, actorId, key, found, 'added', row!)
    const [creator] = await tx.select({ id: user.id, name: user.name }).from(user).where(eq(user.id, actorId))
    return toResponse(row!, creator!)
  })
}

export function updateReminder(database: Pick<Database, 'transaction'>, actorId: string, key: string, reminderId: string, input: UpdateReminderInput) {
  return writing(database, actorId, key, async (tx, found) => {
    const { reminder, createdBy } = await findReminder(tx, found.id, reminderId)
    // A time, date rule or recurrence that is sent back unchanged leaves the series, and a snooze, as they are.
    const at = input.at === undefined || new Date(input.at).getTime() === reminder.dueAt?.getTime() ? undefined : new Date(input.at)
    const relative = input.relative === undefined || (input.relative.fieldId === reminder.dateFieldId
      && input.relative.days === reminder.offsetDays && input.relative.time === reminder.timeOfDay)
      ? undefined
      : input.relative
    const follows = relative !== undefined || (at === undefined && reminder.offsetDays !== null)
    if (follows && input.recurrence) throw new RelativeReminderError('A reminder that follows a date cannot repeat')
    const next = follows ? null : input.recurrence
    const recurrence = next === undefined || next === reminder.recurrence ? undefined : next
    const note = input.note === reminder.note ? undefined : input.note
    if (at === undefined && relative === undefined && recurrence === undefined && note === undefined) return toResponse(reminder, createdBy)
    // The field it already follows may be archived meanwhile: only a new one is checked.
    if (relative?.fieldId && relative.fieldId !== reminder.dateFieldId) await assertDateField(tx, found, relative.fieldId)
    const rescheduled = at !== undefined || relative !== undefined || recurrence !== undefined
    let row = await save(tx, reminder.id, {
      ...(note === undefined ? {} : { note }),
      ...(recurrence === undefined ? {} : { recurrence, startsAt: reminder.slotAt }),
      ...(at === undefined ? {} : { startsAt: at, slotAt: at, dueAt: at, dateFieldId: null, offsetDays: null, timeOfDay: null }),
      ...(relative === undefined ? {} : { ...relativeColumns(relative), recurrence: null, startsAt: null, slotAt: null, dueAt: null }),
      // The zone belongs to whoever set the schedule: editing the note leaves it.
      ...(rescheduled && input.timeZone ? { timeZone: input.timeZone } : {})
    })
    if (relative) row = await schedule(tx, row.id)
    await record(tx, actorId, key, found, 'edited', row)
    return toResponse(row, createdBy)
  })
}

/** Moves only the current occurrence: the ones after it stay on schedule. */
export function snoozeReminder(database: Pick<Database, 'transaction'>, actorId: string, key: string, reminderId: string, until: string, now = new Date()) {
  return writing(database, actorId, key, async (tx, found) => {
    const { reminder, createdBy } = await findReminder(tx, found.id, reminderId)
    if (!reminder.dueAt) throw new ReminderDormantError()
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
    if (new Date(at).getTime() !== reminder.dueAt?.getTime()) throw new ReminderMovedError()
    // Only a fixed reminder recurs, and it always has its times.
    const next = reminder.recurrence
      && nextSlot(reminder.startsAt!, reminder.slotAt! > now ? reminder.slotAt! : now, reminder.recurrence, reminder.timeZone)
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
