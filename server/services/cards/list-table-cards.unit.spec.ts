import { randomUUID } from 'node:crypto'

import { eq, inArray } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { listCardTypes, resolveMainTypeId } from '#server/services/cards/card-type'
import { user } from '#server/database/schema/auth'
import { card } from '#server/database/schema/card'
import { cardCustomFieldValue } from '#server/database/schema/card-custom-field-value'
import { project } from '#server/database/schema/project'
import { createCustomField, updateCustomField } from '#server/services/projects/custom-fields'
import { createDefaultSections } from '#server/services/projects/sections'
import { tableCardsQuerySchema } from '#shared/contracts/card'
import { inRollbackTransaction, type DatabaseTransaction } from '~~/test/helpers/database'
import { syncProjectOwners } from '~~/test/helpers/project-owners'
import { statusIdOf } from '~~/test/helpers/status'
import { listTableCards, TableCursorError } from './list-table-cards'

type Values = Array<Partial<typeof cardCustomFieldValue.$inferInsert> | undefined>

// CF-1 to CF-5: an epic-less backlog where every built-in column has a tie and, where it can, an empty value.
async function withTable(body: (context: {
  transaction: DatabaseTransaction
  projectId: string
  ownerId: string
  ids: string[]
  field: (input: Parameters<typeof createCustomField>[3], values: (options: { id: string }[]) => Values) => Promise<string>
  page: (query: Record<string, unknown>) => Promise<{ keys: number[], nextCursor?: string, matching: number, total: number }>
  all: (query: Record<string, unknown>) => Promise<number[]>
}) => Promise<void>) {
  await inRollbackTransaction(async (transaction) => {
    const ownerId = randomUUID()
    await transaction.insert(user).values({ id: ownerId, name: 'Owner', email: `${ownerId}@example.com` })
    const [created] = await transaction.insert(project).values({ ownerId, name: 'Confetti', prefix: 'CF' }).returning()
    const projectId = created!.id
    await syncProjectOwners(transaction)
    await createDefaultSections(transaction, projectId)
    const [todo, doing, done] = await Promise.all((['todo', 'in_progress', 'done'] as const).map(status => statusIdOf(transaction, projectId, status)))
    const rows = [
      { title: 'beta', statusId: done!, priority: 'urgent' as const, estimate: 3, dueDate: '2027-01-02' },
      { title: 'Alpha', statusId: todo!, priority: 'low' as const, estimate: null, dueDate: null },
      { title: 'gamma', statusId: doing!, priority: null, estimate: 1, dueDate: '2026-12-31' },
      { title: 'alpha', statusId: todo!, priority: 'high' as const, estimate: 3, dueDate: null },
      { title: 'Delta', statusId: doing!, priority: 'medium' as const, estimate: 8, dueDate: '2027-01-02' }
    ]
    const cards = await transaction.insert(card).values(rows.map((row, index) => ({
      ...row, projectId, number: index + 1, rank: 5 - index, type: 'issue' as const, backlogSection: 'ready' as const
    }))).returning({ id: card.id, number: card.number })
    cards.sort((a, b) => a.number - b.number)

    const page = async (query: Record<string, unknown>) => {
      const result = (await listTableCards(transaction, projectId, ownerId, tableCardsQuerySchema.parse(query)))!
      return { keys: result.items.map(item => item.number), nextCursor: result.nextCursor, matching: result.matching, total: result.total }
    }

    await body({
      transaction,
      projectId,
      ownerId,
      ids: cards.map(item => item.id),
      field: async (input, values) => {
        const field = (await createCustomField(transaction as never, ownerId, projectId, input))!
        const inserted = values(field.options).flatMap((value, index) => value ? [{ ...value, projectId, cardId: cards[index]!.id, fieldId: field.id }] : [])
        await transaction.insert(cardCustomFieldValue).values(inserted)
        return field.id
      },
      page,
      // Two rows a page, so ties and empty values fall on page breaks.
      all: async (query) => {
        const keys: number[] = []
        let cursor: string | undefined
        do {
          const next = await page({ ...query, limit: 2, cursor })
          keys.push(...next.keys)
          cursor = next.nextCursor
          expect(keys.length).toBeLessThanOrEqual(5)
        } while (cursor)
        expect((await page(query)).keys).toEqual(keys)
        return keys
      }
    })
  })
}

test('sorts every built-in column both ways, empty values last, ties in key order', async () => {
  await withTable(async ({ all }) => {
    const sorted = async (sort: string) => [await all({ sort }), await all({ sort, direction: 'desc' })]

    expect(await sorted('key')).toEqual([[1, 2, 3, 4, 5], [5, 4, 3, 2, 1]])
    expect(await sorted('title')).toEqual([[2, 4, 1, 5, 3], [3, 5, 1, 2, 4]])
    expect(await sorted('status')).toEqual([[2, 4, 3, 5, 1], [1, 3, 5, 2, 4]])
    expect(await sorted('priority')).toEqual([[2, 5, 4, 1, 3], [1, 4, 5, 2, 3]])
    expect(await sorted('estimate')).toEqual([[3, 1, 4, 5, 2], [5, 1, 4, 3, 2]])
    expect(await sorted('dueDate')).toEqual([[3, 1, 5, 2, 4], [1, 5, 3, 2, 4]])
  })
})

test('sorts every custom field type both ways', async () => {
  await withTable(async ({ field, all }) => {
    const sorted = async (sort: string) => [await all({ sort }), await all({ sort, direction: 'desc' })]
    const text = await field({ name: 'Company', type: 'text' }, () => [{ textValue: 'beta' }, undefined, { textValue: 'Alpha' }, { textValue: 'alpha' }])
    const url = await field({ name: 'Link', type: 'url' }, () => [{ textValue: 'https://b.example' }, undefined, { textValue: 'https://a.example' }])
    // 9 before 10: numbers, not strings.
    const number = await field({ name: 'Hours', type: 'number' }, () => [{ numberValue: '10' }, undefined, { numberValue: '9' }, { numberValue: '-1.5' }, { numberValue: '9' }])
    const currency = await field({ name: 'Salary', type: 'currency', currency: 'EUR' }, () => [{ numberValue: '100.50' }, { numberValue: '100.05' }, undefined, { numberValue: '0.00' }])
    const date = await field({ name: 'Follow-up', type: 'date' }, () => [{ dateValue: '2027-01-05' }, undefined, { dateValue: '2026-12-28' }])
    const checkbox = await field({ name: 'Remote', type: 'checkbox' }, () => [{ booleanValue: true }, undefined, { booleanValue: false }, { booleanValue: true }])
    // Option order, not option name.
    const select = await field({ name: 'Stage', type: 'single_select', options: [{ name: 'Sent' }, { name: 'Interview' }] }, ([sent, interview]) => [
      { optionId: interview!.id }, undefined, { optionId: sent!.id }, { optionId: interview!.id }
    ])

    expect(await sorted(text)).toEqual([[3, 4, 1, 2, 5], [1, 3, 4, 2, 5]])
    expect(await sorted(url)).toEqual([[3, 1, 2, 4, 5], [1, 3, 2, 4, 5]])
    expect(await sorted(number)).toEqual([[4, 3, 5, 1, 2], [1, 3, 5, 4, 2]])
    expect(await sorted(currency)).toEqual([[4, 2, 1, 3, 5], [1, 2, 4, 3, 5]])
    expect(await sorted(date)).toEqual([[3, 1, 2, 4, 5], [1, 3, 2, 4, 5]])
    expect(await sorted(checkbox)).toEqual([[2, 3, 5, 1, 4], [1, 4, 2, 3, 5]])
    expect(await sorted(select)).toEqual([[3, 1, 4, 2, 5], [1, 4, 3, 2, 5]])
  })
})

test('a page starts after the last row seen, also when rows changed in between', async () => {
  await withTable(async ({ transaction, ids, page }) => {
    const first = await page({ sort: 'estimate', limit: 2 })
    expect(first.keys).toEqual([3, 1])
    // A row already seen moves to the end and one not yet seen to the front: neither repeats the other rows.
    await transaction.update(card).set({ estimate: 13 }).where(eq(card.id, ids[2]!))
    await transaction.update(card).set({ estimate: 1 }).where(eq(card.id, ids[1]!))

    expect((await page({ sort: 'estimate', limit: 5, cursor: first.nextCursor })).keys).toEqual([4, 5, 3])
  })
})

test('lists every unarchived issue of a member, with the filters and every active field', async () => {
  await withTable(async ({ transaction, projectId, ownerId, ids, field, page }) => {
    const hours = await field({ name: 'Hours', type: 'number' }, () => [{ numberValue: '1' }, { numberValue: '2' }])
    await transaction.update(card).set({ archivedAt: new Date() }).where(eq(card.id, ids[2]!))
    await transaction.update(card).set({ type: 'epic', typeId: (await listCardTypes(transaction, projectId))[0]!.id, estimate: null, priority: null, dueDate: null }).where(eq(card.id, ids[4]!))

    expect((await page({})).keys).toEqual([1, 2, 4])
    expect((await page({ field: `${hours}:gte:2` })).keys).toEqual([2])
    const { items } = (await listTableCards(transaction, projectId, ownerId, tableCardsQuerySchema.parse({})))!
    // Not shown on board cards, still a table column.
    expect(items[0]!.customFields).toMatchObject([{ id: hours, value: 1 }])
    expect(await listTableCards(transaction, projectId, randomUUID(), tableCardsQuerySchema.parse({}))).toBeUndefined()

    await updateCustomField(transaction as never, ownerId, projectId, hours, { archived: true })
    expect((await page({ sort: hours, direction: 'desc' })).keys).toEqual([1, 2, 4])
    expect((await page({ sort: randomUUID() })).keys).toEqual([1, 2, 4])
  })
})

test('rejects a cursor that is broken or from another sort', async () => {
  await withTable(async ({ page }) => {
    const { nextCursor } = await page({ sort: 'title', limit: 1 })
    const forged = Buffer.from(JSON.stringify(['estimate', 'asc', 'many', 1])).toString('base64url')

    for (const query of [{ cursor: 'nonsense' }, { cursor: nextCursor }, { sort: 'title', direction: 'desc', cursor: nextCursor }, { sort: 'estimate', cursor: forged }]) {
      await expect(page(query)).rejects.toThrow(TableCursorError)
    }
  })
})

test('narrows by text in the key or title and by issue kind', async () => {
  await withTable(async ({ transaction, projectId, ids, page }) => {
    await transaction.update(card).set({ typeId: await resolveMainTypeId(transaction, projectId, { kind: 'bug' }) }).where(eq(card.id, ids[0]!))
    await transaction.update(card).set({ typeId: await resolveMainTypeId(transaction, projectId, { kind: 'story' }) }).where(eq(card.id, ids[1]!))

    expect((await page({ q: ' ALPH ' })).keys).toEqual([2, 4])
    expect((await page({ q: 'cf-3' })).keys).toEqual([3])
    // Text, not a pattern.
    expect((await page({ q: '%' })).keys).toEqual([])
    expect((await page({ kind: 'bug' })).keys).toEqual([1])
    expect((await page({ kind: ['story', 'unspecified'] })).keys).toEqual([2, 3, 4, 5])
  })
})

test('narrows by section and sorts in backlog order', async () => {
  await withTable(async ({ transaction, ids, page }) => {
    await transaction.update(card).set({ backlogSection: 'inbox' }).where(eq(card.id, ids[2]!))
    await transaction.update(card).set({ backlogSection: 'refined' }).where(eq(card.id, ids[0]!))

    expect((await page({ section: 'inbox' })).keys).toEqual([3])
    expect((await page({ section: ['inbox', 'refined'] })).keys).toEqual([1, 3])
    // Ready, Refined, Inbox is the order of a new project's sections.
    expect((await page({ sort: 'section' })).keys).toEqual([2, 4, 5, 1, 3])
  })
})

test('counts the matching and all issues, whatever the page', async () => {
  await withTable(async ({ transaction, ids, page }) => {
    await transaction.update(card).set({ backlogSection: 'inbox' }).where(inArray(card.id, [ids[0]!, ids[1]!, ids[2]!]))

    expect(await page({ limit: '2' })).toMatchObject({ matching: 5, total: 5 })
    expect(await page({ limit: '2', section: 'inbox' })).toMatchObject({ matching: 3, total: 5 })
  })
})

test('sorts a range field by from, then to, an open from first and no value last', async () => {
  await withTable(async ({ field, all }) => {
    const number = await field({ name: 'Size', type: 'range', rangeOf: 'number' }, () => [
      { numberRangeValue: '[5,9]' }, undefined, { numberRangeValue: '[,2]' }, { numberRangeValue: '[5,7]' }, { numberRangeValue: '[5,]' }
    ])
    const date = await field({ name: 'Period', type: 'range', rangeOf: 'date' }, () => [
      { dateRangeValue: '[2027-02-01,]' }, { dateRangeValue: '[2027-01-01,2027-01-31]' }
    ])

    expect([await all({ sort: number }), await all({ sort: number, direction: 'desc' })]).toEqual([[3, 4, 1, 5, 2], [5, 1, 4, 3, 2]])
    expect([await all({ sort: date }), await all({ sort: date, direction: 'desc' })]).toEqual([[2, 1, 3, 4, 5], [1, 2, 3, 4, 5]])
  })
})
