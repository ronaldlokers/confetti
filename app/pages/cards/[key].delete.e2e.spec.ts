import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let projectId: string | undefined
let userId: string | undefined
let email: string | undefined

const track = (rows: CreatedRows) => {
  projectId = rows.projectId
  userId = rows.userId
  email = rows.email
}

registerCleanup(() => {
  const rows = { projectId, userId, email }
  projectId = undefined
  userId = undefined
  email = undefined
  return rows
})

describe('deleting issues and epics', async () => {
  await setupE2e()

  const open = async (page: Page, path: string) => {
    await page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
  }
  const rowsOf = (id: string) => database.select().from(card).where(eq(card.projectId, id))
  const status = (page: Page, path: string, method = 'get') => page.context().request.fetch(new URL(path, page.url()).href, { method, data: method === 'get' || method === 'delete' ? undefined : { title: 'x' } }).then(response => response.status())

  test('deletes an issue and its tasks from the card page by keyboard, after a confirmation naming it', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seedCardPage(track, { prefix })
    const [issue] = await database.insert(card).values({ projectId: id, number: 1, rank: 1, title: 'Doomed issue' }).returning()
    await database.insert(card).values([
      { projectId: id, number: 2, rank: 2, title: 'Doomed task', type: 'task', parentCardId: issue!.id },
      { projectId: id, number: 3, rank: 3, title: 'Survivor' }
    ])
    await open(page, `/cards/${prefix}-1`)

    const trigger = page.getByRole('button', { name: `Delete ${prefix}-1`, exact: true })
    await trigger.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    expect(await dialog.getByRole('heading').innerText()).toBe(`Delete ${prefix}-1 Doomed issue?`)
    expect(await dialog.innerText()).toContain('Its task is deleted with it.')

    // Escape cancels: the card stays and focus returns to the button that opened the dialog.
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await expect.poll(() => trigger.evaluate(element => element === document.activeElement)).toBe(true)
    expect((await rowsOf(id)).length).toBe(3)

    await page.keyboard.press('Enter')
    await dialog.waitFor()
    const confirm = dialog.locator('[data-confirm-delete]')
    await confirm.focus()
    await page.keyboard.press('Enter')

    await page.waitForURL(url => url.pathname === `/projects/${id}/backlog`)
    await expect.poll(() => page.getByText(`Deleted ${prefix}-1 Doomed issue`, { exact: true }).isVisible()).toBe(true)
    expect((await rowsOf(id)).map(row => row.title)).toEqual(['Survivor'])

    // The old key answers 404 everywhere, including after a reload.
    const response = await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href)
    expect(response?.status()).toBe(404)
    for (const [path, method] of [
      [`/api/v1/cards/${prefix}-1`, 'get'], [`/api/v1/cards/${prefix}-1`, 'patch'], [`/api/v1/cards/${prefix}-1`, 'delete'],
      [`/api/v1/cards/${prefix}-1/events`, 'get'], [`/api/v1/cards/${prefix}-1/tasks`, 'post'], [`/api/v1/cards/${prefix}-2`, 'get']
    ] as const) expect(await status(page, path, method), `${method} ${path}`).toBe(404)
  })

  test('deletes an epic from its panel, leaving its issues without the epic', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seedCardPage(track, { prefix })
    const [epic] = await database.insert(card).values({ projectId: id, number: 1, rank: 1, title: 'Doomed epic', type: 'epic' }).returning()
    await database.insert(card).values([
      { projectId: id, number: 2, rank: 2, title: 'Linked in progress', statusId: await statusIdOf(database, id, 'in_progress'), backlogSection: 'ready', epicId: epic!.id },
      { projectId: id, number: 3, rank: 3, title: 'Linked todo', epicId: epic!.id }
    ])
    const before = await rowsOf(id)
    await open(page, `/projects/${id}/epics?card=${prefix}-1`)
    await expect.poll(() => page.locator(`[data-epic="${prefix}-1"]`).isVisible()).toBe(true)

    // Cancel with the button: nothing is deleted.
    const trigger = page.getByRole('button', { name: `Delete ${prefix}-1`, exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: `Delete ${prefix}-1 Doomed epic?` })
    await dialog.waitFor()
    expect(await dialog.innerText()).toContain('Its 2 linked issues stay, without an epic.')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'detached' })
    expect((await rowsOf(id)).length).toBe(3)

    await trigger.click()
    await dialog.waitFor()
    await dialog.locator('[data-confirm-delete]').click()
    await expect.poll(() => page.url()).not.toContain('card=')
    await expect.poll(async () => (await rowsOf(id)).length).toBe(2)

    const after = await rowsOf(id)
    for (const row of after) {
      const was = before.find(item => item.id === row.id)!
      expect(row.epicId).toBeNull()
      expect([row.statusId, row.backlogSection, row.rank]).toEqual([was.statusId, was.backlogSection, was.rank])
    }
    await expect.poll(() => page.locator('[data-epic]').count()).toBe(0)
  })

  test('the overview timeline lists the deletion as plain text', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seedCardPage(track, { prefix })
    await database.insert(card).values({ projectId: id, number: 1, rank: 1, title: 'Soon gone' })
    await open(page, `/cards/${prefix}-1`)
    await page.getByRole('button', { name: `Delete ${prefix}-1`, exact: true }).click()
    await page.getByRole('dialog').locator('[data-confirm-delete]').click()
    await page.waitForURL(url => url.pathname === `/projects/${id}/backlog`)

    await open(page, `/projects/${id}`)
    const timeline = page.locator('[data-project-timeline]')
    await expect.poll(() => timeline.innerText().then(text => text.replace(/\s+/g, ' '))).toContain(`deleted ${prefix}-1 Soon gone`)
    expect(await timeline.locator(`a[href="/cards/${prefix}-1"]`).count()).toBe(0)
    expect((await database.select().from(card).where(and(eq(card.projectId, id), eq(card.number, 1)))).length).toBe(0)
  })
})
