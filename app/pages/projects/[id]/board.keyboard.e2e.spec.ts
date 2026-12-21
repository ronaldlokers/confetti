import { url } from '@nuxt/test-utils/e2e'
import { describe, expect, test } from 'vitest'
import type { E2ePage as Page } from '~~/test/helpers/page'

import { card } from '~~/server/database/schema/card'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { seedCardPage } from '~~/test/helpers/card-page'
import { statusIdOf } from '~~/test/helpers/status'
import { reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

type Status = 'todo' | 'in_progress' | 'done'

// Card n is CF-n, ranked in that order.
async function openBoard(statuses: Status[]) {
  const { page, projectId } = await seedCardPage(next => (rows = next), { prefix })
  const statusIds = { todo: await statusIdOf(database, projectId, 'todo'), in_progress: await statusIdOf(database, projectId, 'in_progress'), done: await statusIdOf(database, projectId, 'done') }
  await database.insert(card).values(statuses.map((status, index) => ({
    projectId, number: index + 1, rank: index + 1, title: `Card ${index + 1}`, type: 'issue' as const, backlogSection: 'ready' as const, statusId: statusIds[status]
  })))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(url(`/projects/${projectId}/board`), { waitUntil: 'hydration' })
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
  })
  return { page, writes }
}

const keys = (page: Page, status: Status) => page.locator(`[data-board-column="${status}"] [data-board-card]`).evaluateAll(
  els => els.map(el => el.getAttribute('data-board-card'))
)
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('data-board-card'))
const hint = (page: Page) => page.locator('[role="status"]').innerText()
const origin = (page: Page, status: Status) => page.locator(`[data-board-column="${status}"] [data-board-origin-slot]`)

describe('board keyboard move', { timeout: 90000 }, async () => {
  await setupE2e()

  test('moves a card across columns and positions with one request, announcing each step', async () => {
    const { page, writes } = await openBoard(['todo', 'todo', 'in_progress'])
    await expect.poll(() => keys(page, 'todo')).toEqual([`${prefix}-1`, `${prefix}-2`])
    const cf1 = page.locator(`[data-board-card="${prefix}-1"]`)
    expect(await page.locator('#board-move-hint').textContent()).toContain('Press Space to pick up')
    expect(await cf1.getAttribute('aria-describedby')).toBe('board-move-hint')

    // Arrows do nothing until the card is picked up.
    await cf1.focus()
    await page.keyboard.press('ArrowRight')
    expect(await keys(page, 'todo')).toEqual([`${prefix}-1`, `${prefix}-2`])

    await page.keyboard.press('Space')
    await expect.poll(() => hint(page)).toContain(`Moving ${prefix}-1 — To Do, position 1 of 2.`)
    expect(await cf1.getAttribute('data-board-held')).toBe('true')
    expect(await origin(page, 'todo').count()).toBe(0)

    await page.keyboard.press('ArrowRight')
    await expect.poll(() => keys(page, 'in_progress')).toEqual([`${prefix}-1`, `${prefix}-3`])
    expect(await keys(page, 'todo')).toEqual([`${prefix}-2`])
    expect(await origin(page, 'todo').innerText()).toBe(`${prefix}-1 was here`)
    expect(await hint(page)).toContain(`Moving ${prefix}-1 — In Progress, position 1 of 2.`)
    await expect.poll(() => focused(page)).toBe(`${prefix}-1`)

    await page.keyboard.press('ArrowDown')
    await expect.poll(() => keys(page, 'in_progress')).toEqual([`${prefix}-3`, `${prefix}-1`])
    expect(await hint(page)).toContain(`Moving ${prefix}-1 — In Progress, position 2 of 2.`)
    // Past the end of the column is a no-op.
    await page.keyboard.press('ArrowDown')
    expect(await keys(page, 'in_progress')).toEqual([`${prefix}-3`, `${prefix}-1`])
    expect(writes).toEqual([])

    await page.keyboard.press('Space')
    await expect.poll(() => hint(page)).toBe(`${prefix}-1 moved to In Progress, position 2 of 2.`)
    expect(await origin(page, 'todo').count()).toBe(0)
    expect(await page.locator('[data-board-held]').count()).toBe(0)
    await expect.poll(() => focused(page)).toBe(`${prefix}-1`)
    expect(writes).toEqual([`PATCH /api/v1/cards/${prefix}-1/position`])

    await reloadPage(page)
    await expect.poll(() => keys(page, 'in_progress')).toEqual([`${prefix}-3`, `${prefix}-1`])
    expect(await keys(page, 'todo')).toEqual([`${prefix}-2`])
  })

  test('Escape and leaving the card put it back without a request', async () => {
    const { page, writes } = await openBoard(['todo', 'in_progress'])
    await expect.poll(() => keys(page, 'todo')).toEqual([`${prefix}-1`])
    const cf1 = page.locator(`[data-board-card="${prefix}-1"]`)

    await cf1.focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => keys(page, 'in_progress')).toEqual([`${prefix}-1`, `${prefix}-2`])
    await page.keyboard.press('Escape')
    await expect.poll(() => keys(page, 'todo')).toEqual([`${prefix}-1`])
    expect(await keys(page, 'in_progress')).toEqual([`${prefix}-2`])
    expect(await hint(page)).toBe('Move cancelled.')
    await expect.poll(() => focused(page)).toBe(`${prefix}-1`)

    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => keys(page, 'in_progress')).toEqual([`${prefix}-1`, `${prefix}-2`])
    await page.locator(`[data-board-card="${prefix}-2"]`).focus()
    await expect.poll(() => keys(page, 'todo')).toEqual([`${prefix}-1`])
    expect(await keys(page, 'in_progress')).toEqual([`${prefix}-2`])
    expect(await page.locator('[data-board-held]').count()).toBe(0)
    expect(writes).toEqual([])
  })

  test('a card moved into Done goes to the top and stays there', async () => {
    const { page, writes } = await openBoard(['in_progress', 'in_progress', 'in_progress'])
    await expect.poll(() => keys(page, 'in_progress')).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])

    // Done shows recent completions only, so it is filled through the board itself.
    await page.locator(`[data-board-card="${prefix}-1"]`).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Space')
    await expect.poll(() => keys(page, 'done')).toEqual([`${prefix}-1`])

    // CF-3 is second in its column, so only the Done rule puts it first.
    await page.locator(`[data-board-card="${prefix}-3"]`).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => keys(page, 'done')).toEqual([`${prefix}-3`, `${prefix}-1`])
    await page.keyboard.press('ArrowDown')
    expect(await keys(page, 'done')).toEqual([`${prefix}-3`, `${prefix}-1`])
    await page.keyboard.press('Enter')
    await expect.poll(() => hint(page)).toBe(`${prefix}-3 moved to Done, position 1 of 2.`)
    expect(writes).toEqual([`PATCH /api/v1/cards/${prefix}-1/position`, `PATCH /api/v1/cards/${prefix}-3/position`])
    expect(new URL(page.url()).searchParams.has('card')).toBe(false)
  })
})
