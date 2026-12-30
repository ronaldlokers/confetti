import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardCustomFieldValue } from '#server/database/schema/card-custom-field-value'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { createCustomField, updateCustomField } from '../projects/custom-fields'
import { createDefaultSections } from '../projects/sections'
import { CustomFieldValueError } from './card-custom-fields'
import { getCard } from './get-card'
import { listCardEvents } from './list-card-events'
import { InvalidCustomFieldsError, updateCard } from './update-card'

async function seed(transaction: DatabaseTransaction) {
  const ownerId = randomUUID()
  await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
  const [own, other] = await transaction.insert(project)
    .values([{ ownerId, name: 'Jobs', prefix: uniquePrefix() }, { ownerId, name: 'Other', prefix: uniquePrefix() }])
    .returning()
  await syncProjectOwners(transaction)
  await createDefaultSections(transaction, own!.id)
  const [issue] = await transaction.insert(card).values([
    { projectId: own!.id, number: 1, rank: 1, title: 'Application' },
    { projectId: own!.id, number: 2, rank: 2, title: 'Epic', type: 'epic' }
  ]).returning()
  await transaction.insert(card).values({ projectId: own!.id, number: 3, rank: 3, title: 'Task', type: 'task', parentCardId: issue!.id })

  const db = transaction as never
  const create = (input: Parameters<typeof createCustomField>[3], projectId = own!.id) =>
    createCustomField(db, ownerId, projectId, input).then(field => field!)
  const fields = {
    notes: await create({ name: 'Notes', type: 'text' }),
    rounds: await create({ name: 'Rounds', type: 'number' }),
    link: await create({ name: 'Link', type: 'url' }),
    offer: await create({ name: 'Offer', type: 'currency', currency: 'EUR' }),
    bonus: await create({ name: 'Bonus', type: 'currency', currency: 'JPY' }),
    followUp: await create({ name: 'Follow up', type: 'date' }),
    remote: await create({ name: 'Remote', type: 'checkbox' }),
    stage: await create({ name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }, { name: 'Interview' }] }),
    foreign: await create({ name: 'Foreign', type: 'text' }, other!.id)
  }
  const prefix = own!.prefix
  return { ownerId, projectId: own!.id, issueId: issue!.id, key: `${prefix}-1`, epicKey: `${prefix}-2`, taskKey: `${prefix}-3`, fields }
}

const valueEvents = (transaction: DatabaseTransaction, projectId: string) =>
  transaction.select({ type: domainEvent.type, payload: domainEvent.payload }).from(domainEvent)
    .where(and(eq(domainEvent.projectId, projectId), eq(domainEvent.aggregateType, 'card')))

const values = async (transaction: DatabaseTransaction, key: string, ownerId: string) =>
  Object.fromEntries(((await getCard(transaction, key, ownerId))!.customFields ?? []).map(field => [field.name, field.value]))

test('round-trips every field type, keeps zero and false, and lists values in field order', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, key, fields } = await seed(transaction)
    const interview = fields.stage.options[1]!.id
    await updateCard(transaction, ownerId, key, {
      customFields: {
        [fields.stage.id]: interview,
        [fields.notes.id]: '  Recruiter: Sam  ',
        [fields.rounds.id]: 0,
        [fields.link.id]: 'https://jobs.example.com/42',
        [fields.offer.id]: '4250.5',
        [fields.bonus.id]: '007',
        [fields.followUp.id]: '2027-01-15',
        [fields.remote.id]: false
      }
    })

    const detail = (await getCard(transaction, key, ownerId))!
    expect(detail.customFields).toEqual([
      { id: fields.notes.id, name: 'Notes', type: 'text', currency: null, rangeOf: null, archived: false, value: 'Recruiter: Sam' },
      { id: fields.rounds.id, name: 'Rounds', type: 'number', currency: null, rangeOf: null, archived: false, value: 0 },
      { id: fields.link.id, name: 'Link', type: 'url', currency: null, rangeOf: null, archived: false, value: 'https://jobs.example.com/42' },
      { id: fields.offer.id, name: 'Offer', type: 'currency', currency: 'EUR', rangeOf: null, archived: false, value: '4250.50' },
      { id: fields.bonus.id, name: 'Bonus', type: 'currency', currency: 'JPY', rangeOf: null, archived: false, value: '7' },
      { id: fields.followUp.id, name: 'Follow up', type: 'date', currency: null, rangeOf: null, archived: false, value: '2027-01-15' },
      { id: fields.remote.id, name: 'Remote', type: 'checkbox', currency: null, rangeOf: null, archived: false, value: false },
      { id: fields.stage.id, name: 'Stage', type: 'single_select', currency: null, rangeOf: null, archived: false, value: interview }
    ])

    await updateCard(transaction, ownerId, key, { customFields: { [fields.rounds.id]: -2.5, [fields.remote.id]: true, [fields.offer.id]: '-0.00' } })
    expect(await values(transaction, key, ownerId)).toMatchObject({ Rounds: -2.5, Remote: true, Offer: '0.00' })
  })
})

test('clears with null or blank text and writes one event per changed value, none for unchanged ones', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, issueId, key, fields } = await seed(transaction)
    await updateCard(transaction, ownerId, key, { customFields: { [fields.offer.id]: '5000', [fields.notes.id]: 'Hi' } })
    const touched = (await getCard(transaction, key, ownerId))!.updatedAt

    // Same values again: no events and no change to the card.
    expect(await updateCard(transaction, ownerId, key, { customFields: { [fields.offer.id]: '5000.00', [fields.notes.id]: ' Hi ' } }))
      .toMatchObject({ updatedAt: touched })
    await updateCard(transaction, ownerId, key, { customFields: { [fields.offer.id]: '6000', [fields.notes.id]: '   ' } })
    await updateCard(transaction, ownerId, key, { customFields: { [fields.offer.id]: null, [fields.rounds.id]: null } })

    expect(await values(transaction, key, ownerId)).toEqual({})
    expect(await transaction.select().from(cardCustomFieldValue).where(eq(cardCustomFieldValue.cardId, issueId))).toEqual([])
    expect((await valueEvents(transaction, projectId)).map(event => [event.type, event.payload])).toEqual([
      ['card.custom_field.changed', { key, fieldId: fields.offer.id, previous: null, value: '5000.00' }],
      ['card.custom_field.changed', { key, fieldId: fields.notes.id, previous: null, value: 'Hi' }],
      ['card.custom_field.changed', { key, fieldId: fields.offer.id, previous: '5000.00', value: '6000.00' }],
      ['card.custom_field.changed', { key, fieldId: fields.notes.id, previous: 'Hi', value: null }],
      ['card.custom_field.changed', { key, fieldId: fields.offer.id, previous: '6000.00', value: null }]
    ])
  })
})

test('rejects invalid writes and leaves every value of the request unwritten', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, fields } = await seed(transaction)
    const otherStage = (await createCustomField(transaction as never, ownerId, projectId, { name: 'Other stage', type: 'single_select', options: [{ name: 'X' }] }))!
    const invalid: [string, string | number | boolean][] = [
      [randomUUID(), 'unknown field'],
      [fields.foreign.id, 'field of another project'],
      [fields.rounds.id, '3'],
      [fields.notes.id, 7],
      [fields.notes.id, 'x'.repeat(501)],
      [fields.link.id, 'ftp://example.com/file'],
      [fields.link.id, 'not a url'],
      [fields.offer.id, '10.555'],
      [fields.offer.id, 10],
      [fields.bonus.id, '1.5'],
      [fields.followUp.id, '2027-02-30'],
      [fields.remote.id, 'true'],
      [fields.stage.id, otherStage.options[0]!.id],
      [fields.stage.id, 'Applied']
    ]
    for (const [fieldId, value] of invalid) {
      await expect(updateCard(transaction, ownerId, key, { customFields: { [fields.notes.id]: 'Written first', [fieldId]: value } }), `${fieldId}: ${value}`)
        .rejects.toBeInstanceOf(CustomFieldValueError)
    }

    expect(await values(transaction, key, ownerId)).toEqual({})
    expect(await valueEvents(transaction, projectId)).toEqual([])
  })
})

test('keeps archived values readable but refuses writes to archived fields', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, fields } = await seed(transaction)
    await updateCard(transaction, ownerId, key, { customFields: { [fields.offer.id]: '4000', [fields.notes.id]: 'Kept' } })
    await updateCustomField(transaction as never, ownerId, projectId, fields.offer.id, { archived: true })

    for (const value of ['5000', null]) {
      await expect(updateCard(transaction, ownerId, key, { customFields: { [fields.offer.id]: value } })).rejects.toBeInstanceOf(CustomFieldValueError)
    }
    expect((await getCard(transaction, key, ownerId))!.customFields).toEqual([
      expect.objectContaining({ name: 'Notes', archived: false, value: 'Kept' }),
      expect.objectContaining({ name: 'Offer', archived: true, value: '4000.00' })
    ])
  })
})

test('clears a single select whose option is deleted', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, fields } = await seed(transaction)
    const [applied, interview] = fields.stage.options
    await updateCard(transaction, ownerId, key, { customFields: { [fields.stage.id]: interview!.id } })
    await updateCustomField(transaction as never, ownerId, projectId, fields.stage.id, { options: [applied!] })

    expect(await values(transaction, key, ownerId)).toEqual({})
  })
})

test('leaves tasks and epics without custom fields', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, epicKey, taskKey, fields } = await seed(transaction)
    for (const cardKey of [epicKey, taskKey]) {
      await expect(updateCard(transaction, ownerId, cardKey, { customFields: { [fields.notes.id]: 'No' } })).rejects.toBeInstanceOf(InvalidCustomFieldsError)
      expect((await getCard(transaction, cardKey, ownerId))!.customFields).toBeUndefined()
    }
    expect((await getCard(transaction, key, ownerId))!.customFields).toEqual([])
    expect(await valueEvents(transaction, projectId)).toEqual([])
  })
})

test('lists value changes in the timeline with the field and option names they have now', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key, fields } = await seed(transaction)
    const [applied, interview] = fields.stage.options
    await updateCard(transaction, ownerId, key, { customFields: { [fields.offer.id]: '55000', [fields.stage.id]: applied!.id, [fields.remote.id]: false } })
    await updateCard(transaction, ownerId, key, { customFields: { [fields.offer.id]: '62000', [fields.stage.id]: interview!.id, [fields.remote.id]: true } })
    await updateCard(transaction, ownerId, key, { customFields: { [fields.offer.id]: null } })
    // An unchanged write adds nothing.
    await updateCard(transaction, ownerId, key, { customFields: { [fields.remote.id]: true } })

    await updateCustomField(transaction as never, ownerId, projectId, fields.stage.id, { name: 'Phase', options: [{ ...interview!, name: 'Talks' }] })
    await updateCustomField(transaction as never, ownerId, projectId, fields.offer.id, { archived: true })

    const events = (await listCardEvents(transaction, key, ownerId))!.filter(event => event.type === 'card.custom_field.changed')
    const offer = { name: 'Offer', type: 'currency', currency: 'EUR', rangeOf: null, archived: true }
    const stage = { name: 'Phase', type: 'single_select', currency: null, rangeOf: null, archived: false }
    const remote = { name: 'Remote', type: 'checkbox', currency: null, rangeOf: null, archived: false }
    // Newest first; within one write the order is not fixed, so compare as sets per write.
    expect(events.map(event => event.payload)).toEqual(expect.arrayContaining([
      { key, fieldId: fields.offer.id, field: offer, previous: '62000.00', value: null, options: {} },
      { key, fieldId: fields.offer.id, field: offer, previous: '55000.00', value: '62000.00', options: {} },
      { key, fieldId: fields.offer.id, field: offer, previous: null, value: '55000.00', options: {} },
      { key, fieldId: fields.stage.id, field: stage, previous: applied!.id, value: interview!.id, options: { [interview!.id]: 'Talks' } },
      { key, fieldId: fields.stage.id, field: stage, previous: null, value: applied!.id, options: {} },
      { key, fieldId: fields.remote.id, field: remote, previous: false, value: true, options: {} },
      { key, fieldId: fields.remote.id, field: remote, previous: null, value: false, options: {} }
    ]))
    expect(events).toHaveLength(7)
    expect(events[0]!.payload).toMatchObject({ fieldId: fields.offer.id, value: null })
  })
})

test('stores a range with open ends, clears it when both are open, and writes no event for an unchanged one', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key } = await seed(transaction)
    const db = transaction as never
    const period = (await createCustomField(db, ownerId, projectId, { name: 'Period', type: 'range', rangeOf: 'date' }))!
    const budget = (await createCustomField(db, ownerId, projectId, { name: 'Budget', type: 'range', rangeOf: 'currency', currency: 'EUR' }))!
    const size = (await createCustomField(db, ownerId, projectId, { name: 'Size', type: 'range', rangeOf: 'number' }))!
    const set = (customFields: Record<string, unknown>) => updateCard(db, ownerId, key, { customFields } as never)

    await set({ [period.id]: { from: '2027-05-01', to: '2027-05-31' }, [budget.id]: { to: '500.5' }, [size.id]: { from: 3, to: 3 } })
    expect(await values(transaction, key, ownerId)).toEqual({
      Period: { from: '2027-05-01', to: '2027-05-31' }, Budget: { from: null, to: '500.50' }, Size: { from: 3, to: 3 }
    })

    const written = (await valueEvents(transaction, projectId)).length
    await set({ [period.id]: { from: '2027-05-01', to: '2027-05-31' }, [budget.id]: { from: null, to: '500.50' } })
    expect(await valueEvents(transaction, projectId)).toHaveLength(written)

    await set({ [size.id]: { from: null, to: null }, [budget.id]: {} })
    expect(Object.keys(await values(transaction, key, ownerId))).toEqual(['Period'])
  })
})

test.each([
  { case: 'a date after its end', rangeOf: 'date' as const, value: { from: '2027-05-02', to: '2027-05-01' } },
  { case: 'a number above its end', rangeOf: 'number' as const, value: { from: 10, to: 9 } },
  { case: 'an end of the wrong type', rangeOf: 'number' as const, value: { from: '1' } },
  { case: 'a scalar', rangeOf: 'number' as const, value: 4 }
])('refuses $case', async ({ rangeOf, value }) => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, key } = await seed(transaction)
    const db = transaction as never
    const field = (await createCustomField(db, ownerId, projectId, { name: 'Range', type: 'range', rangeOf }))!

    await expect(updateCard(db, ownerId, key, { customFields: { [field.id]: value } } as never)).rejects.toThrow(CustomFieldValueError)
  })
})
