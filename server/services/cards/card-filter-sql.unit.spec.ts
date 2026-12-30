import { randomUUID } from 'node:crypto'

import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardCustomFieldValue } from '#server/database/schema/card-custom-field-value'
import { project } from '#server/database/schema/project'
import { createCustomField, updateCustomField } from '#server/services/projects/custom-fields'
import { createDefaultSections } from '#server/services/projects/sections'
import { cardListQuerySchema } from '#shared/contracts/card'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { statusIdOf } from '~~/test/helpers/status'
import { CustomFieldFilterError } from './card-filter-sql'
import { listBacklogCards } from './list-backlog-cards'
import { listBoardCards } from './list-board-cards'

type FieldInput = Parameters<typeof createCustomField>[3]

// Four issues on a kanban board of the ready section: CF-1 and CF-2 get values, CF-3 gets zero and false, CF-4 nothing.
async function withFields(body: (context: {
  transaction: DatabaseTransaction
  projectId: string
  ownerId: string
  field: (input: FieldInput, values: Array<Partial<typeof cardCustomFieldValue.$inferInsert> | undefined>) => Promise<{ id: string, options: { id: string }[] }>
  find: (...field: string[]) => Promise<string[]>
}) => Promise<void>) {
  await inRollbackTransaction(async (transaction) => {
    const ownerId = randomUUID()
    await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
    const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF', mode: 'kanban', boardSectionKey: 'ready' }).returning()
    const projectId = created!.id
    await syncProjectOwners(transaction)
    await createDefaultSections(transaction, projectId)
    const statusId = await statusIdOf(transaction, projectId, 'todo')
    const cards = await transaction.insert(card).values([1, 2, 3, 4].map(number => ({
      projectId, number, rank: number, title: `Card ${number}`, type: 'issue' as const, backlogSection: 'ready' as const, statusId
    }))).returning({ id: card.id, number: card.number })
    cards.sort((a, b) => a.number - b.number)

    await body({
      transaction,
      projectId,
      ownerId,
      field: async (input, values) => {
        const field = (await createCustomField(transaction as never, ownerId, projectId, input))!
        const rows = values.flatMap((value, index) => value ? [{ ...value, projectId, cardId: cards[index]!.id, fieldId: field.id }] : [])
        if (rows.length) await transaction.insert(cardCustomFieldValue).values(rows)
        return field
      },
      // Through the query schema, so the string format is covered too; board and backlog must agree.
      find: async (...field) => {
        const filters = cardListQuerySchema.parse({ field })
        const backlog = (await listBacklogCards(transaction, projectId, ownerId, filters))!.map(item => item.key)
        const board = (await listBoardCards(transaction, projectId, ownerId, 'recent', new Date(), filters))!.map(item => item.key)
        expect(board).toEqual(backlog)
        return backlog
      }
    })
  })
}

test('text contains, ignoring case and taking wildcards and colons literally', async () => {
  await withFields(async ({ field, find }) => {
    const { id } = await field({ name: 'Company', type: 'text' }, [{ textValue: 'Acme 100% BV' }, { textValue: 'Ac_e: labs' }, { textValue: 'Other' }])

    expect(await find(`${id}:contains:acme`)).toEqual(['CF-1'])
    expect(await find(`${id}:contains:%`)).toEqual(['CF-1'])
    expect(await find(`${id}:contains:c_e`)).toEqual(['CF-2'])
    expect(await find(`${id}:contains:e: l`)).toEqual(['CF-2'])
  })
})

test('number, currency and date ranges are inclusive, zero is a value and no value never matches', async () => {
  await withFields(async ({ field, find }) => {
    const hours = await field({ name: 'Hours', type: 'number' }, [{ numberValue: '32' }, { numberValue: '40' }, { numberValue: '0' }])
    const salary = await field({ name: 'Salary', type: 'currency', currency: 'EUR' }, [{ numberValue: '62000.00' }, { numberValue: '48500.50' }, { numberValue: '0.00' }])
    const followUp = await field({ name: 'Follow-up', type: 'date' }, [{ dateValue: '2026-12-28' }, { dateValue: '2027-01-05' }])

    expect(await find(`${hours.id}:gte:32`)).toEqual(['CF-1', 'CF-2'])
    expect(await find(`${hours.id}:lte:32`)).toEqual(['CF-1', 'CF-3'])
    expect(await find(`${hours.id}:gte:0`, `${hours.id}:lte:0`)).toEqual(['CF-3'])
    expect(await find(`${salary.id}:gte:48500.50`, `${salary.id}:lte:48500.50`)).toEqual(['CF-2'])
    expect(await find(`${salary.id}:lte:0`)).toEqual(['CF-3'])
    expect(await find(`${followUp.id}:gte:2026-12-28`, `${followUp.id}:lte:2026-12-31`)).toEqual(['CF-1'])
    // Fields combine with AND.
    expect(await find(`${hours.id}:gte:32`, `${followUp.id}:gte:2027-01-01`)).toEqual(['CF-2'])
  })
})

test('checkbox false includes issues without a value; select options are any-of', async () => {
  await withFields(async ({ field, find }) => {
    const remote = await field({ name: 'Remote', type: 'checkbox' }, [{ booleanValue: true }, undefined, { booleanValue: false }])
    const stage = await field({ name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }, { name: 'Interview' }] }, [])
    const [applied, interview] = stage.options

    expect(await find(`${remote.id}:is:true`)).toEqual(['CF-1'])
    expect(await find(`${remote.id}:is:false`)).toEqual(['CF-2', 'CF-3', 'CF-4'])
    expect(await find(`${remote.id}:is:true`, `${remote.id}:is:false`)).toEqual(['CF-1', 'CF-2', 'CF-3', 'CF-4'])
    expect(await find(`${stage.id}:is:${applied!.id}`)).toEqual([])
    expect(await find(`${stage.id}:is:${randomUUID()}`)).toEqual([])
    expect(await find(`${stage.id}:is:${applied!.id}`, `${stage.id}:is:${interview!.id}`)).toEqual([])
  })
})

test('select filters match the chosen options', async () => {
  await withFields(async ({ transaction, field, find }) => {
    const stage = await field({ name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }, { name: 'Interview' }] }, [])
    const [applied, interview] = stage.options
    const cards = await transaction.select({ id: card.id, projectId: card.projectId, number: card.number }).from(card).orderBy(card.number)
    await transaction.insert(cardCustomFieldValue).values([applied!, interview!].map((option, index) => ({
      projectId: cards[index]!.projectId, cardId: cards[index]!.id, fieldId: stage.id, optionId: option.id
    })))

    expect(await find(`${stage.id}:is:${interview!.id}`)).toEqual(['CF-2'])
    expect(await find(`${stage.id}:is:${applied!.id}`, `${stage.id}:is:${interview!.id}`)).toEqual(['CF-1', 'CF-2'])
  })
})

test('a filter on an archived, unknown or foreign field is ignored', async () => {
  await withFields(async ({ transaction, projectId, ownerId, field, find }) => {
    const hours = await field({ name: 'Hours', type: 'number' }, [{ numberValue: '32' }])
    await updateCustomField(transaction as never, ownerId, projectId, hours.id, { archived: true })

    expect(await find(`${hours.id}:gte:1`)).toEqual(['CF-1', 'CF-2', 'CF-3', 'CF-4'])
    // Not checked against the type either: an old saved link keeps working.
    expect(await find(`${hours.id}:contains:x`, `${randomUUID()}:is:true`)).toEqual(['CF-1', 'CF-2', 'CF-3', 'CF-4'])
  })
})

test('rejects an operator or value that does not fit the field', async () => {
  await withFields(async ({ field, find }) => {
    const text = await field({ name: 'Company', type: 'text' }, [])
    const url = await field({ name: 'Link', type: 'url' }, [])
    const number = await field({ name: 'Hours', type: 'number' }, [])
    const money = await field({ name: 'Salary', type: 'currency', currency: 'EUR' }, [])
    const date = await field({ name: 'Follow-up', type: 'date' }, [])
    const checkbox = await field({ name: 'Remote', type: 'checkbox' }, [])
    const select = await field({ name: 'Stage', type: 'single_select', options: [{ name: 'Applied' }] }, [])

    for (const filter of [
      `${text.id}:gte:1`, `${url.id}:contains:x`, `${number.id}:is:1`, `${number.id}:gte:many`, `${number.id}:gte: `,
      `${number.id}:gte:1e999`, `${money.id}:gte:1e3`, `${date.id}:lte:2026-02-30`, `${checkbox.id}:is:yes`,
      `${select.id}:is:Applied`, `${select.id}:contains:A`
    ]) {
      await expect(find(filter), filter).rejects.toThrow(CustomFieldFilterError)
    }
  })
})

test('the query refuses a malformed filter', () => {
  const id = randomUUID()

  for (const field of ['Hours:gte:1', `${id}:equals:1`, `${id}:gte`, `${id}:gte:`, `${id}:contains:a\0b`]) {
    expect(cardListQuerySchema.safeParse({ field }).success, field).toBe(false)
  }
  expect(cardListQuerySchema.safeParse({ field: Array.from({ length: 51 }, () => `${id}:gte:1`) }).success).toBe(false)
})

test('a range field matches any overlap, an open end being unbounded', async () => {
  await withFields(async ({ field, find }) => {
    const size = await field({ name: 'Size', type: 'range', rangeOf: 'number' }, [{ numberRangeValue: '[5,10]' }, { numberRangeValue: '[20,]' }, { numberRangeValue: '[,3]' }])
    const period = await field({ name: 'Period', type: 'range', rangeOf: 'date' }, [{ dateRangeValue: '[2027-01-01,2027-01-31]' }])

    // 10 to 20: both ends touch.
    expect(await find(`${size.id}:gte:10`, `${size.id}:lte:20`)).toEqual(['CF-1', 'CF-2'])
    expect(await find(`${size.id}:gte:11`, `${size.id}:lte:19`)).toEqual([])
    expect(await find(`${size.id}:gte:11`)).toEqual(['CF-2'])
    expect(await find(`${size.id}:lte:0`)).toEqual(['CF-3'])
    expect(await find(`${period.id}:gte:2027-01-31`)).toEqual(['CF-1'])
    expect(await find(`${period.id}:gte:2027-02-01`)).toEqual([])
    await expect(find(`${size.id}:gte:x`)).rejects.toThrow()
    await expect(find(`${period.id}:lte:soon`)).rejects.toThrow()
  })
})
