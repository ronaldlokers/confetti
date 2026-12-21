import { url } from '@nuxt/test-utils/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'
import type { E2ePage as Page } from '~~/test/helpers/page'

import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { cardCategory } from '~~/server/services/cards/card-status'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

const DAY = 86_400_000

type Seed = { status: 'todo' | 'in_progress' | 'done', doneAgo?: number }

// Card n is CF-n. A done card with `doneAgo` days gets the status event that finished it.
async function seed(seeds: Seed[], size = { width: 1280, height: 900 }) {
  const { page, projectId } = await seedCardPage(next => (rows = next), { prefix })
  const statusIds = { todo: await statusIdOf(database, projectId, 'todo'), in_progress: await statusIdOf(database, projectId, 'in_progress'), done: await statusIdOf(database, projectId, 'done') }
  const created = await database.insert(card).values(seeds.map((item, index) => ({
    projectId, number: index + 1, rank: index + 1, title: `Card ${index + 1}`, type: 'issue' as const, backlogSection: 'ready' as const, statusId: statusIds[item.status]
  }))).returning({ id: card.id, number: card.number })
  const events = seeds.flatMap((item, index) => item.doneAgo === undefined
    ? []
    : [{
        type: 'card.updated',
        version: 1,
        actorId: rows.userId!,
        projectId,
        aggregateType: 'card',
        aggregateId: created.find(row => row.number === index + 1)!.id,
        payload: { key: `${prefix}-${index + 1}`, changes: { status: 'done' } },
        occurredAt: new Date(Date.now() - item.doneAgo * DAY)
      }])
  if (events.length) await database.insert(domainEvent).values(events)
  await page.setViewportSize(size)
  return { page, projectId }
}

async function openBoard(page: Page, projectId: string) {
  const path = `/projects/${projectId}/board`
  await page.goto(url(path), { waitUntil: 'hydration' })
}

const column = (page: Page, status: string) => page.locator(`[data-board-column="${status}"]`)
const keys = (page: Page, status: string) => column(page, status).locator('[data-board-card]').evaluateAll(
  els => els.map(el => el.getAttribute('data-board-card'))
)
const count = (page: Page, status: string) => column(page, status).locator('header span.tabular-nums').innerText()

describe('board done column', { timeout: 90000 }, async () => {
  await setupE2e()

  test('shows only recently finished cards, most recent first, and Show all reveals the rest', async () => {
    const { page, projectId } = await seed([
      { status: 'done', doneAgo: 5 }, // CF-1
      { status: 'done', doneAgo: 40 }, // CF-2
      { status: 'done', doneAgo: 1 }, // CF-3
      { status: 'in_progress' }, // CF-4
      { status: 'todo' }, // CF-5
      { status: 'done', doneAgo: 20 } // CF-6
    ])
    await openBoard(page, projectId)

    await expect.poll(() => keys(page, 'done')).toEqual([`${prefix}-3`, `${prefix}-1`])
    expect(await keys(page, 'in_progress')).toEqual([`${prefix}-4`])
    expect(await keys(page, 'todo')).toEqual([`${prefix}-5`])
    expect(await count(page, 'done')).toBe('2')

    await page.locator('[data-done-toggle]').click()
    await expect.poll(() => keys(page, 'done')).toEqual([`${prefix}-3`, `${prefix}-1`, `${prefix}-6`, `${prefix}-2`])
    expect(await count(page, 'done')).toBe('4')
    expect(await keys(page, 'todo')).toEqual([`${prefix}-5`])

    await page.locator('[data-done-toggle]').click()
    await expect.poll(() => keys(page, 'done')).toEqual([`${prefix}-3`, `${prefix}-1`])
  })

  test('a card dropped into Done shows at the top', async () => {
    const { page, projectId } = await seed([
      { status: 'done', doneAgo: 3 }, // CF-1
      { status: 'done', doneAgo: 1 }, // CF-2
      { status: 'in_progress' } // CF-3
    ])
    await openBoard(page, projectId)
    await expect.poll(() => keys(page, 'done')).toEqual([`${prefix}-2`, `${prefix}-1`])

    const fire = (selector: string, type: string) => page.locator(selector).evaluate(
      (el, eventType) => {
        const data = (window as unknown as { dragData?: DataTransfer }).dragData ??= new DataTransfer()
        el.dispatchEvent(new DragEvent(eventType, { bubbles: true, cancelable: true, dataTransfer: data }))
      },
      type
    )
    await fire(`[data-board-card="${prefix}-3"]`, 'dragstart')
    await fire('[data-board-column="done"]', 'dragover')
    await fire('[data-board-column="done"]', 'drop')

    await expect.poll(() => keys(page, 'done')).toEqual([`${prefix}-3`, `${prefix}-2`, `${prefix}-1`])
    // The server agrees after a reload: the move is the newest completion.
    await openBoard(page, projectId)
    await expect.poll(() => keys(page, 'done')).toEqual([`${prefix}-3`, `${prefix}-2`, `${prefix}-1`])
    const [moved] = await database.select({ status: cardCategory }).from(card).where(eq(card.projectId, projectId)).orderBy(card.number).offset(2)
    expect(moved!.status).toBe('done')
  })
})
