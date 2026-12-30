import { randomUUID } from 'node:crypto'

import { eq, sql } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { customField } from '#server/database/schema/custom-field'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { CUSTOM_FIELD_MAX_FIELDS } from '#shared/constants/project'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { ArchivedProjectError } from './archive-project'
import { createCustomField, CustomFieldInputError, CustomFieldNameConflictError, listCustomFields, reorderCustomFields, updateCustomField } from './custom-fields'

async function seed(transaction: DatabaseTransaction) {
  const ownerId = randomUUID()
  const otherId = randomUUID()
  await transaction.insert(user).values([
    { id: ownerId, name: 'Owner', email: `${ownerId}@example.com` },
    { id: otherId, name: 'Other', email: `${otherId}@example.com` }
  ])
  const [created, second] = await transaction.insert(project)
    .values([{ ownerId, name: 'Jobs', prefix: uniquePrefix() }, { ownerId, name: 'Other', prefix: uniquePrefix() }])
    .returning()
  await syncProjectOwners(transaction)
  return { ownerId, otherId, projectId: created!.id, secondProjectId: second!.id }
}

const events = (transaction: DatabaseTransaction, projectId: string) =>
  transaction.select({ type: domainEvent.type, aggregateId: domainEvent.aggregateId, payload: domainEvent.payload })
    .from(domainEvent).where(eq(domainEvent.projectId, projectId))
    // One transaction gives every event the same time; cmin counts its statements.
    .orderBy(sql`cmin::text::int`)

test('creates each kind of field at the end of the order, lists them back and writes custom_field.created', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)

    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: ' Notes ', type: 'text' })
    const offer = await createCustomField(transaction as never, ownerId, projectId, { name: 'Offer', type: 'currency', currency: 'EUR' })
    const stage = await createCustomField(transaction as never, ownerId, projectId, { name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }, { name: 'Interview' }] })

    expect(notes).toEqual({ id: expect.any(String), name: 'Notes', type: 'text', currency: null, rangeOf: null, archived: false, showOnCard: false, options: [] })
    expect(offer).toMatchObject({ type: 'currency', currency: 'EUR', options: [] })
    expect(stage!.options.map(option => option.name)).toEqual(['Applied', 'Interview'])
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([notes, offer, stage])
    expect(await events(transaction, projectId)).toEqual([
      { type: 'custom_field.created', aggregateId: notes!.id, payload: { name: 'Notes', type: 'text', currency: null, rangeOf: null, options: [] } },
      { type: 'custom_field.created', aggregateId: offer!.id, payload: { name: 'Offer', type: 'currency', currency: 'EUR', rangeOf: null, options: [] } },
      { type: 'custom_field.created', aggregateId: stage!.id, payload: { name: 'Stage', type: 'single_select', currency: null, rangeOf: null, options: stage!.options } }
    ])
  })
})

test('rejects unknown currencies, missing currencies or options, duplicate option names and extra properties', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const invalid = [
      { name: 'Offer', type: 'currency', currency: 'XYZ' },
      { name: 'Offer', type: 'currency', currency: 'eur' },
      { name: 'Offer', type: 'currency' },
      { name: 'Stage', type: 'single_select', options: [] },
      { name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }, { name: ' applied ' }] },
      { name: 'Stage', type: 'single_select', options: Array.from({ length: 51 }, (_, index) => ({ name: `Option ${index}` })) },
      { name: 'Notes', type: 'text', currency: 'EUR' },
      { name: 'Notes', type: 'text', options: [{ name: 'A' }] },
      { name: 'Notes', type: 'colour' },
      { name: 'a'.repeat(41), type: 'text' },
      { name: '  ', type: 'text' }
    ]
    for (const input of invalid) {
      await expect(createCustomField(transaction as never, ownerId, projectId, input as never)).rejects.toThrow()
    }
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([])
  })
})

test('refuses a name the project already has, ignoring case and including archived fields', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const old = await createCustomField(transaction as never, ownerId, projectId, { name: 'Old', type: 'text' })
    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: 'Notes', type: 'text' })
    await transaction.update(customField).set({ archivedAt: new Date() }).where(eq(customField.id, old!.id))

    await expect(createCustomField(transaction as never, ownerId, projectId, { name: 'NOTES', type: 'number' })).rejects.toBeInstanceOf(CustomFieldNameConflictError)
    await expect(createCustomField(transaction as never, ownerId, projectId, { name: 'old', type: 'text' })).rejects.toBeInstanceOf(CustomFieldNameConflictError)
    await expect(updateCustomField(transaction as never, ownerId, projectId, notes!.id, { name: 'OLD' })).rejects.toBeInstanceOf(CustomFieldNameConflictError)
  })
})

test('leaves archived fields out of the list and counts only active fields towards the limit', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    await transaction.insert(customField).values(Array.from({ length: CUSTOM_FIELD_MAX_FIELDS }, (_, index) => ({ projectId, name: `Field ${index}`, type: 'text' as const, position: index + 1 })))

    await expect(createCustomField(transaction as never, ownerId, projectId, { name: 'One more', type: 'text' })).rejects.toBeInstanceOf(CustomFieldInputError)

    await transaction.update(customField).set({ archivedAt: new Date() }).where(eq(customField.name, 'Field 0'))
    const added = await createCustomField(transaction as never, ownerId, projectId, { name: 'One more', type: 'text' })
    const listed = await listCustomFields(transaction, projectId, ownerId)

    expect(listed).toHaveLength(CUSTOM_FIELD_MAX_FIELDS)
    expect(listed!.map(field => field.name)).not.toContain('Field 0')
    expect(listed!.at(-1)).toEqual(added)
  })
})

test('renames and changes the currency with one custom_field.updated, and writes nothing for an unchanged patch', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const offer = await createCustomField(transaction as never, ownerId, projectId, { name: 'Offer', type: 'currency', currency: 'EUR' })

    const updated = await updateCustomField(transaction as never, ownerId, projectId, offer!.id, { name: ' Salary ', currency: 'USD' })
    await updateCustomField(transaction as never, ownerId, projectId, offer!.id, { name: 'Salary', currency: 'USD' })

    expect(updated).toEqual({ ...offer, name: 'Salary', currency: 'USD' })
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([updated])
    expect((await events(transaction, projectId)).filter(event => event.type === 'custom_field.updated')).toEqual([{
      type: 'custom_field.updated',
      aggregateId: offer!.id,
      payload: { name: 'Salary', changes: { name: 'Salary', currency: 'USD' }, previous: { name: 'Offer', currency: 'EUR' } }
    }])
  })
})

test('replaces options: renames and reorders by id, swaps names, adds new ones and deletes left-out ones', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const stage = await createCustomField(transaction as never, ownerId, projectId, { name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }, { name: 'Interview' }, { name: 'Rejected' }] })
    const [applied, interview] = stage!.options

    const updated = await updateCustomField(transaction as never, ownerId, projectId, stage!.id, {
      options: [{ id: interview!.id, name: 'Applied' }, { name: 'Offer' }, { id: applied!.id, name: 'Interview' }]
    })

    expect(updated!.options).toEqual([{ id: interview!.id, name: 'Applied' }, { id: expect.any(String), name: 'Offer' }, { id: applied!.id, name: 'Interview' }])
    expect((await listCustomFields(transaction, projectId, ownerId))![0]!.options).toEqual(updated!.options)
    expect((await events(transaction, projectId)).find(event => event.type === 'custom_field.updated')!.payload)
      .toEqual({ name: 'Stage', changes: { options: updated!.options }, previous: { options: stage!.options } })
  })
})

test('rejects a currency or options the field does not have and an option id of another field', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: 'Notes', type: 'text' })
    const offer = await createCustomField(transaction as never, ownerId, projectId, { name: 'Offer', type: 'currency', currency: 'EUR' })
    const stage = await createCustomField(transaction as never, ownerId, projectId, { name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }] })
    const other = await createCustomField(transaction as never, ownerId, projectId, { name: 'Source', type: 'single_select', options: [{ name: 'Referral' }] })

    await expect(updateCustomField(transaction as never, ownerId, projectId, notes!.id, { currency: 'EUR' })).rejects.toBeInstanceOf(CustomFieldInputError)
    await expect(updateCustomField(transaction as never, ownerId, projectId, offer!.id, { options: [{ name: 'A' }] })).rejects.toBeInstanceOf(CustomFieldInputError)
    await expect(updateCustomField(transaction as never, ownerId, projectId, stage!.id, { options: [{ id: other!.options[0]!.id, name: 'Referral' }] })).rejects.toBeInstanceOf(CustomFieldInputError)
    await expect(updateCustomField(transaction as never, ownerId, projectId, stage!.id, { options: [] })).rejects.toThrow()
    expect((await events(transaction, projectId)).map(event => event.type)).not.toContain('custom_field.updated')
  })
})

test('keeps fields to their project and owner', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, projectId, secondProjectId } = await seed(transaction)
    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: 'Notes', type: 'text' })

    expect(await listCustomFields(transaction, projectId, otherId)).toBeUndefined()
    expect(await listCustomFields(transaction, secondProjectId, ownerId)).toEqual([])
    expect(await createCustomField(transaction as never, otherId, projectId, { name: 'Mine', type: 'text' })).toBeUndefined()
    expect(await updateCustomField(transaction as never, otherId, projectId, notes!.id, { name: 'Mine' })).toBeUndefined()
    expect(await updateCustomField(transaction as never, ownerId, secondProjectId, notes!.id, { name: 'Moved' })).toBeUndefined()
    // The same name is free in another project.
    await expect(createCustomField(transaction as never, ownerId, secondProjectId, { name: 'Notes', type: 'text' })).resolves.toBeDefined()
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([notes])
  })
})

test('refuses changes in an archived project', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: 'Notes', type: 'text' })
    await transaction.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId))

    await expect(createCustomField(transaction as never, ownerId, projectId, { name: 'More', type: 'text' })).rejects.toBeInstanceOf(ArchivedProjectError)
    await expect(updateCustomField(transaction as never, ownerId, projectId, notes!.id, { name: 'Renamed' })).rejects.toBeInstanceOf(ArchivedProjectError)
    await expect(updateCustomField(transaction as never, ownerId, projectId, notes!.id, { archived: true })).rejects.toBeInstanceOf(ArchivedProjectError)
    await expect(reorderCustomFields(transaction as never, ownerId, projectId, [notes!.id])).rejects.toBeInstanceOf(ArchivedProjectError)
  })
})

test('archives a field out of the active list but keeps it and its options, and restores it to the end', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const stage = await createCustomField(transaction as never, ownerId, projectId, { name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }] })
    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: 'Notes', type: 'text' })
    const offer = await createCustomField(transaction as never, ownerId, projectId, { name: 'Offer', type: 'currency', currency: 'EUR' })

    const archived = await updateCustomField(transaction as never, ownerId, projectId, stage!.id, { archived: true })
    expect(archived).toEqual({ ...stage, archived: true })
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([notes, offer])
    // Archived fields come after the active ones, even though Stage was first.
    expect(await listCustomFields(transaction, projectId, ownerId, true)).toEqual([notes, offer, archived])

    // Archiving again changes nothing; an archived field stays editable.
    await updateCustomField(transaction as never, ownerId, projectId, stage!.id, { archived: true })
    const renamed = await updateCustomField(transaction as never, ownerId, projectId, stage!.id, { name: 'Phase' })
    expect(renamed).toEqual({ ...archived, name: 'Phase' })

    const restored = await updateCustomField(transaction as never, ownerId, projectId, stage!.id, { archived: false })
    expect(restored).toEqual({ ...stage, name: 'Phase' })
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([notes, offer, restored])
    expect((await events(transaction, projectId)).filter(event => event.type !== 'custom_field.created')).toEqual([
      { type: 'custom_field.archived', aggregateId: stage!.id, payload: { name: 'Stage' } },
      { type: 'custom_field.updated', aggregateId: stage!.id, payload: { name: 'Phase', changes: { name: 'Phase' }, previous: { name: 'Stage' } } },
      { type: 'custom_field.restored', aggregateId: stage!.id, payload: { name: 'Phase' } }
    ])
  })
})

test('shows at most four active fields on cards, never an archived one, and archiving takes a field off cards', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const fields = []
    for (const name of ['Stage', 'Follow-up', 'Offer', 'Remote', 'Salary']) {
      fields.push((await createCustomField(transaction as never, ownerId, projectId, { name, type: 'text' }))!)
    }
    const [stage, followUp, offer, remote, salary] = fields as [typeof fields[0], typeof fields[0], typeof fields[0], typeof fields[0], typeof fields[0]]
    expect(stage.showOnCard).toBe(false)

    for (const field of [stage, followUp, offer, remote]) {
      expect(await updateCustomField(transaction as never, ownerId, projectId, field.id, { showOnCard: true })).toEqual({ ...field, showOnCard: true })
    }
    await expect(updateCustomField(transaction as never, ownerId, projectId, salary.id, { showOnCard: true })).rejects.toBeInstanceOf(CustomFieldInputError)
    // Turning on a field that is already on does not count it twice.
    await updateCustomField(transaction as never, ownerId, projectId, stage.id, { showOnCard: true })

    // Archiving takes Stage off cards, which makes room for Salary; an archived field cannot go back on.
    expect(await updateCustomField(transaction as never, ownerId, projectId, stage.id, { archived: true })).toEqual({ ...stage, archived: true, showOnCard: false })
    await expect(updateCustomField(transaction as never, ownerId, projectId, stage.id, { showOnCard: true })).rejects.toBeInstanceOf(CustomFieldInputError)
    await updateCustomField(transaction as never, ownerId, projectId, salary.id, { showOnCard: true })
    // Restored, Stage comes back off cards, so the limit holds.
    expect((await updateCustomField(transaction as never, ownerId, projectId, stage.id, { archived: false }))!.showOnCard).toBe(false)
    await updateCustomField(transaction as never, ownerId, projectId, offer.id, { showOnCard: false })

    expect((await listCustomFields(transaction, projectId, ownerId))!.filter(field => field.showOnCard).map(field => field.name)).toEqual(['Follow-up', 'Remote', 'Salary'])
    const updates = (await events(transaction, projectId)).filter(event => event.type === 'custom_field.updated')
    expect(updates).toHaveLength(6)
    expect(updates.at(-1)).toEqual({ type: 'custom_field.updated', aggregateId: offer.id, payload: { name: 'Offer', changes: { showOnCard: false }, previous: { showOnCard: true } } })
  })
})

test('refuses to restore a field when the project already has the maximum of active fields', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const old = await createCustomField(transaction as never, ownerId, projectId, { name: 'Old', type: 'text' })
    await updateCustomField(transaction as never, ownerId, projectId, old!.id, { archived: true })
    await transaction.insert(customField).values(Array.from({ length: CUSTOM_FIELD_MAX_FIELDS }, (_, index) => ({ projectId, name: `Field ${index}`, type: 'text' as const, position: index + 2 })))

    await expect(updateCustomField(transaction as never, ownerId, projectId, old!.id, { archived: false })).rejects.toBeInstanceOf(CustomFieldInputError)
    expect((await events(transaction, projectId)).map(event => event.type)).not.toContain('custom_field.restored')
  })
})

test('reorders the active fields, keeps the order on reload and leaves archived fields after them', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: 'Notes', type: 'text' })
    const offer = await createCustomField(transaction as never, ownerId, projectId, { name: 'Offer', type: 'currency', currency: 'EUR' })
    const stage = await createCustomField(transaction as never, ownerId, projectId, { name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }] })
    const old = await createCustomField(transaction as never, ownerId, projectId, { name: 'Old', type: 'text' })
    const archived = await updateCustomField(transaction as never, ownerId, projectId, old!.id, { archived: true })

    const reordered = await reorderCustomFields(transaction as never, ownerId, projectId, [stage!.id, notes!.id, offer!.id])

    expect(reordered).toEqual([stage, notes, offer])
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([stage, notes, offer])
    expect(await listCustomFields(transaction, projectId, ownerId, true)).toEqual([stage, notes, offer, archived])
  })
})

test('refuses an order that misses, repeats or adds a field, and leaves the order as it was', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId, secondProjectId } = await seed(transaction)
    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: 'Notes', type: 'text' })
    const offer = await createCustomField(transaction as never, ownerId, projectId, { name: 'Offer', type: 'currency', currency: 'EUR' })
    const old = await createCustomField(transaction as never, ownerId, projectId, { name: 'Old', type: 'text' })
    await updateCustomField(transaction as never, ownerId, projectId, old!.id, { archived: true })
    const elsewhere = await createCustomField(transaction as never, ownerId, secondProjectId, { name: 'Notes', type: 'text' })

    const invalid = [
      [offer!.id],
      [offer!.id, notes!.id, notes!.id],
      [offer!.id, notes!.id, old!.id],
      [offer!.id, elsewhere!.id],
      [offer!.id, notes!.id, elsewhere!.id],
      [offer!.id, randomUUID()]
    ]
    for (const ids of invalid) {
      await expect(reorderCustomFields(transaction as never, ownerId, projectId, ids)).rejects.toBeInstanceOf(CustomFieldInputError)
    }
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([notes, offer])
  })
})

test('keeps archiving and reordering to the project\'s owner and the field\'s project', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, otherId, projectId, secondProjectId } = await seed(transaction)
    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: 'Notes', type: 'text' })

    expect(await updateCustomField(transaction as never, otherId, projectId, notes!.id, { archived: true })).toBeUndefined()
    expect(await updateCustomField(transaction as never, ownerId, secondProjectId, notes!.id, { archived: true })).toBeUndefined()
    expect(await reorderCustomFields(transaction as never, otherId, projectId, [notes!.id])).toBeUndefined()
    await expect(reorderCustomFields(transaction as never, ownerId, secondProjectId, [notes!.id])).rejects.toBeInstanceOf(CustomFieldInputError)
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([notes])
    expect(await listCustomFields(transaction, projectId, otherId, true)).toBeUndefined()
  })
})

test('a range field has a data type, and a currency only when that is currency', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)
    const budget = await createCustomField(transaction as never, ownerId, projectId, { name: 'Budget', type: 'range', rangeOf: 'currency', currency: 'EUR' })
    const period = await createCustomField(transaction as never, ownerId, projectId, { name: 'Period', type: 'range', rangeOf: 'date' })

    expect(budget).toMatchObject({ type: 'range', rangeOf: 'currency', currency: 'EUR' })
    expect(period).toMatchObject({ type: 'range', rangeOf: 'date', currency: null })
    expect(await updateCustomField(transaction as never, ownerId, projectId, budget!.id, { currency: 'USD' })).toMatchObject({ currency: 'USD', rangeOf: 'currency' })
    await expect(updateCustomField(transaction as never, ownerId, projectId, period!.id, { currency: 'USD' })).rejects.toBeInstanceOf(CustomFieldInputError)
    await expect(createCustomField(transaction as never, ownerId, projectId, { name: 'Bare', type: 'range', rangeOf: 'currency' })).rejects.toThrow()
    await expect(createCustomField(transaction as never, ownerId, projectId, { name: 'Extra', type: 'range', rangeOf: 'number', currency: 'EUR' })).rejects.toThrow()
  })
})
