import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { ArchivedProjectError, setProjectArchived } from '#server/services/projects/archive-project'
import { createDefaultSections } from '#server/services/projects/sections'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { setCardArchived } from './archive-card'
import { completeReminder, createReminder, deleteReminder, listReminders, nextSlot, snoozeReminder, updateReminder } from './card-reminders'
import { createCard } from './create-card'
import { listCardEvents } from './list-card-events'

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
  const done = await completeReminder(tx, owner, key, created.id, edited.at, new Date('2026-01-20T12:00:00Z'))
  expect(done).toMatchObject({ at: '2026-01-26T08:00:00.000Z', completedAt: null })
  // A second person completing the occurrence that was just completed skips nothing.
  await expect(completeReminder(tx, owner, key, created.id, edited.at)).rejects.toThrow('has moved')
  // Completing early moves to the time after the scheduled one, not to the same one again.
  expect((await completeReminder(tx, owner, key, created.id, done.at, new Date('2026-01-21T12:00:00Z'))).at).toBe('2026-02-02T08:00:00.000Z')
}))

test('a completed or deleted one-off reminder leaves the list and stays in the history', () => fixture(async (tx, owner, key) => {
  const later = await createReminder(tx, owner, key, { at: '2026-05-02T09:00:00Z', timeZone: zone })
  const sooner = await createReminder(tx, owner, key, { at: '2026-05-01T09:00:00Z', timeZone: zone })
  expect((await listReminders(tx, owner, key)).map(row => row.id)).toEqual([sooner.id, later.id])
  await updateReminder(tx, owner, key, later.id, {})
  expect((await completeReminder(tx, owner, key, sooner.id, sooner.at)).completedAt).not.toBeNull()
  await expect(completeReminder(tx, owner, key, sooner.id, sooner.at)).rejects.toThrow('Reminder not found')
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
