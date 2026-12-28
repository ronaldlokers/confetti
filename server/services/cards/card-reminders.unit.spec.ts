import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { eq } from 'drizzle-orm'

import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { ArchivedProjectError, setProjectArchived } from '#server/services/projects/archive-project'
import { createCustomField, updateCustomField } from '#server/services/projects/custom-fields'
import { createDefaultSections } from '#server/services/projects/sections'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { setCardArchived } from './archive-card'
import { completeReminder, createReminder, deleteReminder, listMyReminders, listReminders, nextSlot, snoozeReminder, updateReminder } from './card-reminders'
import { createCard } from './create-card'
import { listCardEvents } from './list-card-events'
import { updateCard } from './update-card'
import { createReminderSchema } from '#shared/contracts/card-reminder'

async function fixture(run: (tx: DatabaseTransaction, owner: string, key: string, projectId: string) => Promise<void>) {
  await inRollbackTransaction(async (tx) => {
    const owner = randomUUID()
    await tx.insert(user).values({ id: owner, name: 'Owner', email: `${owner}@example.com` })
    const [created] = await tx.insert(project).values({ ownerId: owner, name: 'Reminders', prefix: 'RM' }).returning()
    await syncProjectOwners(tx)
    await createDefaultSections(tx, created!.id)
    const card = await createCard(tx, owner, created!.id, { title: 'Party', description: null, backlogSection: 'ready' })
    await run(tx, owner, card.key, created!.id)
  })
}

const zone = 'Europe/Amsterdam'

test.each([
  // The clocks go forward on 29 March 2026: 09:00 stays 09:00.
  ['daily', '2026-03-28T08:00:00Z', '2026-03-28T08:00:00Z', '2026-03-29T07:00:00.000Z'],
  // Missed occurrences are skipped, the weekday stays.
  ['weekly', '2026-01-05T08:00:00Z', '2026-02-04T12:00:00Z', '2026-02-09T08:00:00.000Z'],
  // The 31st is clamped in February and comes back in March.
  ['monthly', '2026-01-31T08:00:00Z', '2026-01-31T08:00:00Z', '2026-02-28T08:00:00.000Z'],
  ['monthly', '2026-01-31T08:00:00Z', '2026-02-28T08:00:00Z', '2026-03-31T07:00:00.000Z'],
  // A series that started long ago.
  ['daily', '2000-01-01T08:00:00Z', '2026-06-01T12:00:00Z', '2026-06-02T07:00:00.000Z']
] as const)('the next %s time from %s after %s is %s', (recurrence, start, after, expected) => {
  expect(nextSlot(new Date(start), new Date(after), recurrence, zone).toISOString()).toBe(expected)
})

test('a recurring reminder keeps its schedule through a snooze and a late completion', () => fixture(async (tx, owner, key) => {
  const created = await createReminder(tx, owner, key, { at: '2026-01-05T09:00:00+01:00', timeZone: zone, recurrence: 'weekly', note: 'Order cake' })
  expect(created).toMatchObject({ at: '2026-01-05T08:00:00.000Z', createdBy: { id: owner, name: 'Owner' }, completedAt: null })
  const now = new Date('2026-01-05T12:00:00Z')
  await expect(snoozeReminder(tx, owner, key, created.id, '2026-01-05T11:00:00Z', now)).rejects.toThrow('future')
  expect((await snoozeReminder(tx, owner, key, created.id, '2026-01-07T15:00:00Z', now)).at).toBe('2026-01-07T15:00:00.000Z')
  // A new note alone leaves the snooze and the series, also when the form sends the rest back unchanged.
  const edited = await updateReminder(tx, owner, key, created.id, { at: '2026-01-07T15:00:00Z', recurrence: 'weekly', timeZone: 'Asia/Tokyo', note: 'Order two cakes' })
  expect(edited).toMatchObject({ at: '2026-01-07T15:00:00.000Z', timeZone: zone, note: 'Order two cakes' })
  const done = await completeReminder(tx, owner, key, created.id, edited.at!, new Date('2026-01-20T12:00:00Z'))
  expect(done).toMatchObject({ at: '2026-01-26T08:00:00.000Z', completedAt: null })
  // A second person completing the occurrence that was just completed skips nothing.
  await expect(completeReminder(tx, owner, key, created.id, edited.at!)).rejects.toThrow('has moved')
  // Completing early moves to the time after the scheduled one, not to the same one again.
  expect((await completeReminder(tx, owner, key, created.id, done.at!, new Date('2026-01-21T12:00:00Z'))).at).toBe('2026-02-02T08:00:00.000Z')
}))

test('a completed or deleted one-off reminder leaves the list and stays in the history', () => fixture(async (tx, owner, key) => {
  const later = await createReminder(tx, owner, key, { at: '2026-05-02T09:00:00Z', timeZone: zone })
  const sooner = await createReminder(tx, owner, key, { at: '2026-05-01T09:00:00Z', timeZone: zone })
  expect((await listReminders(tx, owner, key)).map(row => row.id)).toEqual([sooner.id, later.id])
  await updateReminder(tx, owner, key, later.id, {})
  expect((await completeReminder(tx, owner, key, sooner.id, sooner.at!)).completedAt).not.toBeNull()
  await expect(completeReminder(tx, owner, key, sooner.id, sooner.at!)).rejects.toThrow('Reminder not found')
  await deleteReminder(tx, owner, key, later.id)
  expect(await listReminders(tx, owner, key)).toEqual([])
  const events = await listCardEvents(tx, key, owner)
  const actions = events!.flatMap(event => event.type === 'card.reminder.changed' ? [event.payload.action] : [])
  // One event each: the empty update wrote none.
  expect(actions.toSorted()).toEqual(['added', 'added', 'completed', 'deleted'])
}))

test('strangers, other cards and archived cards or projects cannot change reminders', () => fixture(async (tx, owner, key, projectId) => {
  const input = { at: '2026-05-01T09:00:00Z', timeZone: zone }
  const reminder = await createReminder(tx, owner, key, input)
  await expect(listReminders(tx, randomUUID(), key)).rejects.toThrow('Card not found')
  const other = await createCard(tx, owner, projectId, { title: 'Other', description: null, backlogSection: 'ready' })
  await expect(deleteReminder(tx, owner, other.key, reminder.id)).rejects.toThrow('Reminder not found')
  await setCardArchived(tx, owner, key, true)
  await expect(createReminder(tx, owner, key, input)).rejects.toThrow('Card is archived')
  expect(await listReminders(tx, owner, key)).toHaveLength(1)
  await setProjectArchived(tx, owner, projectId, true)
  await expect(createReminder(tx, owner, other.key, input)).rejects.toBeInstanceOf(ArchivedProjectError)
}))

const beforeDue = { fieldId: null, days: -2, time: '09:00' }

test('a relative reminder follows the due date, dropping a snooze and a completion when it moves', () => fixture(async (tx, owner, key) => {
  const created = await createReminder(tx, owner, key, { relative: beforeDue, timeZone: zone })
  expect(created).toMatchObject({ at: null, relative: beforeDue })
  const at = async () => (await listReminders(tx, owner, key))[0]?.at

  // The clocks go forward on 29 March 2026: two days before is 09:00 at either offset.
  await updateCard(tx, owner, key, { dueDate: '2026-03-30' })
  expect(await at()).toBe('2026-03-28T08:00:00.000Z')
  await updateCard(tx, owner, key, { dueDate: '2026-04-10' })
  expect(await at()).toBe('2026-04-08T07:00:00.000Z')

  // A change that leaves the date keeps the snooze.
  await snoozeReminder(tx, owner, key, created.id, '2026-04-09T10:00:00Z', new Date('2026-04-08T12:00:00Z'))
  await updateCard(tx, owner, key, { title: 'Bigger party', dueDate: '2026-04-10' })
  await updateReminder(tx, owner, key, created.id, { relative: beforeDue, note: 'Cake' })
  expect(await at()).toBe('2026-04-09T10:00:00.000Z')
  await updateCard(tx, owner, key, { dueDate: '2026-04-20' })
  expect(await at()).toBe('2026-04-18T07:00:00.000Z')

  await completeReminder(tx, owner, key, created.id, '2026-04-18T07:00:00Z')
  await updateCard(tx, owner, key, { title: 'Party' })
  expect(await listReminders(tx, owner, key)).toEqual([])
  // Clearing the date leaves a completed reminder completed, and so does setting the same date again.
  await updateCard(tx, owner, key, { dueDate: null })
  await updateCard(tx, owner, key, { dueDate: '2026-04-20' })
  expect(await listReminders(tx, owner, key)).toEqual([])
  await updateCard(tx, owner, key, { dueDate: '2026-05-05' })
  expect(await at()).toBe('2026-05-03T07:00:00.000Z')
}))

test('a relative reminder without a date is dormant: listed last, not completed or snoozed', () => fixture(async (tx, owner, key) => {
  await updateCard(tx, owner, key, { dueDate: '2026-04-10' })
  const relative = await createReminder(tx, owner, key, { relative: beforeDue, timeZone: zone })
  expect(relative.at).toBe('2026-04-08T07:00:00.000Z')
  const absolute = await createReminder(tx, owner, key, { at: '2027-01-01T09:00:00Z', timeZone: zone })
  await updateCard(tx, owner, key, { dueDate: null })
  expect((await listReminders(tx, owner, key)).map(row => [row.id, row.at])).toEqual([[absolute.id, '2027-01-01T09:00:00.000Z'], [relative.id, null]])
  await expect(completeReminder(tx, owner, key, relative.id, relative.at!)).rejects.toThrow('has moved')
  await expect(snoozeReminder(tx, owner, key, relative.id, '2030-01-01T00:00:00Z')).rejects.toThrow('has no date')
}))

test('a relative reminder follows a date field and lapses while the field is archived', () => fixture(async (tx, owner, key, projectId) => {
  const field = (await createCustomField(tx, owner, projectId, { name: 'Launch', type: 'date' }))!
  const text = (await createCustomField(tx, owner, projectId, { name: 'Venue', type: 'text' }))!
  const relative = { fieldId: field.id, days: 1, time: '17:30' }
  await expect(createReminder(tx, owner, key, { relative: { ...relative, fieldId: text.id }, timeZone: zone })).rejects.toThrow('date field')
  await expect(createReminder(tx, owner, key, { relative: { ...relative, fieldId: randomUUID() }, timeZone: zone })).rejects.toThrow('date field')
  const created = await createReminder(tx, owner, key, { relative, timeZone: zone })
  const at = async () => (await listReminders(tx, owner, key))[0]!.at

  await updateCard(tx, owner, key, { customFields: { [field.id]: '2026-06-01' } })
  expect(await at()).toBe('2026-06-02T15:30:00.000Z')
  await updateCustomField(tx, owner, projectId, field.id, { archived: true })
  expect(await at()).toBeNull()
  // Its other settings can still be edited while the field is gone.
  await updateReminder(tx, owner, key, created.id, { relative: { ...relative, days: 0 } })
  await updateCustomField(tx, owner, projectId, field.id, { archived: false })
  expect(await at()).toBe('2026-06-01T15:30:00.000Z')
  await updateCard(tx, owner, key, { customFields: { [field.id]: null } })
  expect(await at()).toBeNull()
}))

test('a reminder can change between a fixed time and a relative one', () => fixture(async (tx, owner, key) => {
  await updateCard(tx, owner, key, { dueDate: '2026-04-10' })
  const { id } = await createReminder(tx, owner, key, { at: '2026-01-05T09:00:00Z', timeZone: zone, recurrence: 'weekly' })
  await expect(updateReminder(tx, owner, key, id, { relative: beforeDue, recurrence: 'daily' })).rejects.toThrow('cannot repeat')
  expect(await updateReminder(tx, owner, key, id, { relative: beforeDue })).toMatchObject({ at: '2026-04-08T07:00:00.000Z', relative: beforeDue, recurrence: null })
  await expect(updateReminder(tx, owner, key, id, { recurrence: 'daily' })).rejects.toThrow('cannot repeat')
  expect(await updateReminder(tx, owner, key, id, { at: '2026-05-01T09:00:00Z' })).toMatchObject({ at: '2026-05-01T09:00:00.000Z', relative: null })
  await updateCard(tx, owner, key, { dueDate: '2026-06-10' })
  expect((await listReminders(tx, owner, key))[0]!.at).toBe('2026-05-01T09:00:00.000Z')
}))

test.each([
  ['neither time nor date', { timeZone: zone }],
  ['both', { timeZone: zone, at: '2026-05-01T09:00:00Z', relative: beforeDue }],
  ['a repeating relative one', { timeZone: zone, relative: beforeDue, recurrence: 'daily' }],
  ['a bad time of day', { timeZone: zone, relative: { ...beforeDue, time: '9:00' } }]
])('a new reminder with %s is refused', (_, input) => {
  expect(createReminderSchema.safeParse(input).success).toBe(false)
})

test('your reminders are those of your cards and of your unassigned cards, in the projects you can reach', () => fixture(async (tx, owner, key, projectId) => {
  const other = randomUUID()
  await tx.insert(user).values({ id: other, name: 'Other', email: `${other}@example.com` })
  await tx.insert(projectMember).values({ projectId, userId: other, role: 'member' })
  const newCard = async (actor: string, title: string, assigneeIds: string[] = []) => {
    const created = await createCard(tx, actor, projectId, { title, description: null, backlogSection: 'ready' })
    if (assigneeIds.length) await updateCard(tx, actor, created.key, { assigneeIds })
    return created.key
  }
  const remind = (cardKey: string, at: string) => createReminder(tx, owner, cardKey, { at, timeZone: zone, note: cardKey })
  const mine = async (actor = owner, readable?: string[], writable?: string[]) =>
    (await listMyReminders(tx, actor, readable, writable)).map(row => row.card.key)

  const assignedToMe = await newCard(other, 'Mine by assignment', [owner])
  const unassigned = key
  const theirs = await newCard(owner, 'Mine but given away', [other])
  const notMine = await newCard(other, 'Theirs, unassigned')
  await remind(unassigned, '2026-05-03T09:00:00Z')
  await remind(assignedToMe, '2026-05-01T09:00:00Z')
  await remind(theirs, '2026-05-02T09:00:00Z')
  await remind(notMine, '2026-05-04T09:00:00Z')
  const done = await remind(unassigned, '2026-05-05T09:00:00Z')
  await completeReminder(tx, owner, unassigned, done.id, done.at!)
  // Waits for a due date the card does not have.
  await createReminder(tx, owner, unassigned, { relative: { fieldId: null, days: 0, time: '09:00' }, timeZone: zone })

  expect(await mine()).toEqual([assignedToMe, unassigned])
  expect(await mine(other)).toEqual([theirs, notMine])
  const [first] = await listMyReminders(tx, owner)
  expect(first).toMatchObject({ card: { title: 'Mine by assignment' }, project: { id: projectId, name: 'Reminders' }, canChange: true })
  // A token: only what it may read, and no changes without write access.
  expect(await mine(owner, [])).toEqual([])
  expect((await listMyReminders(tx, owner, [projectId], [])).map(row => row.canChange)).toEqual([false, false])
  // A Viewer can have created the card before losing the role.
  await tx.update(projectMember).set({ role: 'viewer' }).where(eq(projectMember.userId, other))
  expect((await listMyReminders(tx, other)).map(row => row.canChange)).toEqual([false, false])

  await setCardArchived(tx, owner, assignedToMe, true)
  expect(await mine()).toEqual([unassigned])
  await setProjectArchived(tx, owner, projectId, true)
  expect(await mine()).toEqual([])
}))
