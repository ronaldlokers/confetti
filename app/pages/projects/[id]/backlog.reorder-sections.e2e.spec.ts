import { setupE2e } from '~~/test/e2e'
import { asc, eq } from 'drizzle-orm'
import { type E2ePage as Page, waitForIdle } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { section } from '~~/server/database/schema/section'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}

registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

const order = ['Ready', 'Refined', 'Inbox']

async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  await database.insert(card).values([
    { projectId, number: 1, rank: 1, title: 'Ready one', backlogSection: 'ready' },
    { projectId, number: 2, rank: 2, title: 'Ready two', backlogSection: 'ready' },
    { projectId, number: 3, rank: 3, title: 'Refined one', backlogSection: 'refined' },
    { projectId, number: 4, rank: 4, title: 'Inbox one', backlogSection: 'inbox' },
    { projectId, number: 5, rank: 5, title: 'Inbox two', backlogSection: 'inbox' }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, `/projects/${projectId}/backlog`)
  await expect.poll(() => headings(page)).toEqual(order)
  return { page, projectId }
}

async function open(page: Page, path: string) {
  await page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
}

const headings = (page: Page) => page.locator('[data-backlog-list] [data-backlog-section] [data-section-title]').allTextContents()
  .then(texts => texts.map(text => text.trim()))
const storedKeys = async (projectId: string) =>
  (await database.select({ key: section.key }).from(section).where(eq(section.projectId, projectId)).orderBy(asc(section.position))).map(item => item.key)
const storedCards = async (projectId: string) =>
  (await database.select({ number: card.number, section: card.backlogSection, rank: card.rank }).from(card)
    .where(eq(card.projectId, projectId)).orderBy(asc(card.rank))).map(item => `${item.number}@${item.section}`)
const focusedIs = (page: Page, selector: string) => page.evaluate(selector => document.activeElement?.matches(selector) ?? false, selector)
const cardsIn = (page: Page, key: string) => page.locator(`[data-backlog-section="${key}"] [data-card-row]`)
  .evaluateAll(items => items.map(item => item.getAttribute('data-card-row')))

// Drags the grip of one section onto another section (anywhere on it), which puts it right under that one.
// Returns what the drop showed: the highlighted section and the label on the line under it.
async function dragSection(page: Page, from: string, onto: string, at = 0.5) {
  const handle = (await page.locator(`[data-backlog-section="${from}"] [data-section-handle]`).boundingBox())!
  const target = (await page.locator(`[data-backlog-section="${onto}"]`).boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 + 4, { steps: 3 })
  await page.mouse.move(target.x + 120, target.y + target.height * at, { steps: 12 })
  await expect.poll(() => page.locator('[data-section-drop-line]').count()).toBe(1)
  const shown = {
    target: await page.locator('[data-section-drop-target]').getAttribute('data-backlog-section'),
    label: (await page.locator('[data-section-drop-line]').innerText()).trim()
  }
  await page.mouse.up()
  // The next gesture starts once the save is done: its response redraws the sections.
  await waitForIdle(page)
  return shown
}

describe('reordering backlog sections', async () => {
  await setupE2e()

  test('drops a section under the one it is dropped on; the order and the cards stay after a reload', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const cardsBefore = await storedCards(projectId)

    // Anywhere on a section, top or bottom, the drop goes under it, and the drag says so.
    expect(await dragSection(page, 'inbox', 'ready', 0.1)).toEqual({ target: 'ready', label: 'Move Inbox under Ready' })
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Inbox', 'Refined'])
    await expect.poll(() => storedKeys(projectId)).toEqual(['ready', 'inbox', 'refined'])

    // Dropped on the last section, it goes to the bottom.
    expect(await dragSection(page, 'inbox', 'refined', 0.1)).toEqual({ target: 'refined', label: 'Move Inbox under Refined' })
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])
    await dragSection(page, 'refined', 'inbox', 0.9)
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Inbox', 'Refined'])

    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Inbox', 'Refined'])
    expect(await storedKeys(projectId)).toEqual(['ready', 'inbox', 'refined'])
    expect(await cardsIn(page, 'ready')).toEqual([`${prefix}-1`, `${prefix}-2`])
    expect(await cardsIn(page, 'inbox')).toEqual([`${prefix}-4`, `${prefix}-5`])
    expect((await storedCards(projectId)).toSorted()).toEqual(cardsBefore.toSorted())

    await open(page, `/projects/${projectId}`)
    await expect.poll(() => page.locator('[data-project-timeline]').innerText().then(text => text.replace(/\s+/g, ' '))).toContain('moved the section Refined')
  })

  test('keeps the section that feeds the board on top: no handle, no menu moves, no drop above it, and the API refuses', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    expect(await page.locator('[data-backlog-section="ready"] [data-section-handle]').getAttribute('draggable')).toBe('false')
    expect(await page.locator('[data-backlog-section="refined"] [data-section-handle]').getAttribute('draggable')).toBe('true')

    const itemDisabled = async (name: string) => (await page.getByRole('menuitem', { name }).getAttribute('aria-disabled')) === 'true'
    for (const [key, up, down] of [['ready', true, true], ['refined', true, false], ['inbox', false, true]] as const) {
      await page.locator(`[data-section-actions="${key}"]`).focus()
      await page.keyboard.press('Enter')
      await page.getByRole('menuitem', { name: 'Move up' }).waitFor()
      expect([key, await itemDisabled('Move up'), await itemDisabled('Move down')]).toEqual([key, up, down])
      await page.keyboard.press('Escape')
      await expect.poll(() => page.getByRole('menuitem', { name: 'Move up' }).count()).toBe(0)
    }

    // Over Ready, a section can only go under it; Refined already sits there, so nothing is offered.
    const handle = (await page.locator('[data-backlog-section="refined"] [data-section-handle]').boundingBox())!
    const ready = (await page.locator('[data-backlog-section="ready"]').boundingBox())!
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(handle.x + 5, handle.y + 8, { steps: 3 })
    await page.mouse.move(ready.x + 120, ready.y + ready.height * 0.1, { steps: 12 })
    expect(await page.locator('[data-section-drop-line]').count()).toBe(0)
    expect(await page.locator('[data-section-drop-target]').count()).toBe(0)
    await page.mouse.up()
    expect(await headings(page)).toEqual(order)

    const answers = await page.evaluate(async (id) => {
      const send = async (key: string, beforeKey: string | null) => {
        const response = await fetch(`/api/v1/projects/${id}/sections/${key}/position`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ beforeKey }) })
        return { status: response.status, error: (await response.json()).error }
      }
      return { above: await send('inbox', 'ready'), pinned: await send('ready', null), unknown: await send('inbox', 'nope'), missing: await send('nope', null) }
    }, projectId)
    expect(answers.above).toEqual({ status: 422, error: { code: 'validation', message: 'The section that feeds the board stays at the top' } })
    expect(answers.pinned).toEqual(answers.above)
    expect(answers.unknown.status).toBe(422)
    expect(answers.missing.status).toBe(404)
    expect(await storedKeys(projectId)).toEqual(['ready', 'refined', 'inbox'])
  })

  test('moves a section with Move up and Move down, announces it and keeps focus', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const live = page.locator('[role="status"][aria-live="assertive"]').first()

    await page.locator('[data-section-actions="inbox"]').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: 'Move up' }).click()
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Inbox', 'Refined'])
    await expect.poll(() => live.textContent()).toContain('Moved Inbox to position 2 of 3.')
    await expect.poll(() => focusedIs(page, '[data-section-actions="inbox"]')).toBe(true)
    expect(await storedKeys(projectId)).toEqual(['ready', 'inbox', 'refined'])

    // By keyboard only. The menu opens on its first item (Rename section): Move up, then Move down are below it.
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: 'Move down' }).waitFor()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])
    await expect.poll(() => live.textContent()).toContain('Moved Inbox to position 3 of 3.')
    await expect.poll(() => focusedIs(page, '[data-section-actions="inbox"]')).toBe(true)
    expect(await storedKeys(projectId)).toEqual(['ready', 'refined', 'inbox'])
  })

  test('restores the order and shows an error when the move fails', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    await page.route('**/api/v1/projects/*/sections/*/position', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))

    await page.locator('[data-section-actions="inbox"]').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: 'Move up' }).click()
    await expect.poll(() => page.getByText('Section not moved').count()).toBeGreaterThan(0)
    await expect.poll(() => headings(page)).toEqual(order)
    expect(await cardsIn(page, 'inbox')).toEqual([`${prefix}-4`, `${prefix}-5`])
    expect(await storedKeys(projectId)).toEqual(['ready', 'refined', 'inbox'])

    // The same for a drag, once the closing menu no longer blocks the pointer.
    await expect.poll(() => page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none')
    await dragSection(page, 'inbox', 'ready')
    await expect.poll(() => page.getByText('Section not moved').count()).toBeGreaterThan(0)
    await expect.poll(() => headings(page)).toEqual(order)
    expect(await storedKeys(projectId)).toEqual(['ready', 'refined', 'inbox'])
  })

  test('card moves across reordered sections still land in the right section', { timeout: 90_000 }, async () => {
    const { page, projectId } = await seed()
    await page.locator('[data-section-actions="inbox"]').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: 'Move up' }).click()
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Inbox', 'Refined'])
    await expect.poll(() => storedKeys(projectId)).toEqual(['ready', 'inbox', 'refined'])
    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Inbox', 'Refined'])
    // The cards follow the new section order.
    expect(await storedCards(projectId)).toEqual(['1@ready', '2@ready', '4@inbox', '5@inbox', '3@refined'])

    // Keyboard: the first Ready card steps down twice, into the start of Inbox.
    await page.locator(`[data-card-row="${prefix}-1"] [data-row-handle]`).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Space')
    await expect.poll(async () => (await storedCards(projectId)).includes('1@inbox')).toBe(true)
    expect(await storedCards(projectId)).toEqual(['2@ready', '1@inbox', '4@inbox', '5@inbox', '3@refined'])

    // Boundary, by keyboard: Refined's card (CF-3) moves up into Inbox with the divider.
    await page.locator('[data-backlog-boundary="inbox-refined"]').focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Space')
    await expect.poll(async () => (await storedCards(projectId)).includes('3@inbox')).toBe(true)
    expect(await storedCards(projectId)).toEqual(['2@ready', '1@inbox', '4@inbox', '5@inbox', '3@inbox'])
    expect(await cardsIn(page, 'inbox')).toEqual([`${prefix}-1`, `${prefix}-4`, `${prefix}-5`, `${prefix}-3`])
  })
})
