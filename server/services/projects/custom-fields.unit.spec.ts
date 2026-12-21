import { randomUUID } from 'node:crypto'
import { env } from 'node:process'

import { eq } from 'drizzle-orm'
import { TransactionRollbackError } from 'drizzle-orm/errors'
import { afterAll, expect, test } from 'vitest'

import { createDatabase, type Database } from '#server/database'
import { user } from '#server/database/schema/auth'
import { customField } from '#server/database/schema/custom-field'
import { domainEvent } from '#server/database/schema/domain-event'
import { project } from '#server/database/schema/project'
import { CUSTOM_FIELD_MAX_FIELDS } from '#shared/constants/project'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { ArchivedProjectError } from './archive-project'
import { createCustomField, CustomFieldInputError, CustomFieldNameConflictError, listCustomFields, updateCustomField } from './custom-fields'

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required to run database tests')
}

const database = createDatabase(databaseUrl)
type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0]

afterAll(async () => {
  await database.$client.end()
})

async function inRollbackTransaction(assertions: (transaction: DatabaseTransaction) => Promise<void>) {
  try {
    await database.transaction(async (transaction) => {
      await assertions(transaction)
      transaction.rollback()
    })
  } catch (error) {
    if (error instanceof TransactionRollbackError) return
    throw error
  }
  throw new Error('Test transaction was not rolled back')
}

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
  return { ownerId, otherId, projectId: created!.id, secondProjectId: second!.id }
}

const events = (transaction: DatabaseTransaction, projectId: string) =>
  transaction.select({ type: domainEvent.type, aggregateId: domainEvent.aggregateId, payload: domainEvent.payload })
    .from(domainEvent).where(eq(domainEvent.projectId, projectId))

test('creates each kind of field at the end of the order, lists them back and writes custom_field.created', async () => {
  await inRollbackTransaction(async (transaction) => {
    const { ownerId, projectId } = await seed(transaction)

    const notes = await createCustomField(transaction as never, ownerId, projectId, { name: ' Notes ', type: 'text' })
    const offer = await createCustomField(transaction as never, ownerId, projectId, { name: 'Offer', type: 'currency', currency: 'EUR' })
    const stage = await createCustomField(transaction as never, ownerId, projectId, { name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }, { name: 'Interview' }] })

    expect(notes).toEqual({ id: expect.any(String), name: 'Notes', type: 'text', currency: null, archived: false, options: [] })
    expect(offer).toMatchObject({ type: 'currency', currency: 'EUR', options: [] })
    expect(stage!.options.map(option => option.name)).toEqual(['Applied', 'Interview'])
    expect(await listCustomFields(transaction, projectId, ownerId)).toEqual([notes, offer, stage])
    expect(await events(transaction, projectId)).toEqual([
      { type: 'custom_field.created', aggregateId: notes!.id, payload: { name: 'Notes', type: 'text', currency: null, options: [] } },
      { type: 'custom_field.created', aggregateId: offer!.id, payload: { name: 'Offer', type: 'currency', currency: 'EUR', options: [] } },
      { type: 'custom_field.created', aggregateId: stage!.id, payload: { name: 'Stage', type: 'single_select', currency: null, options: stage!.options } }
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
  })
})
