import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let created: CreatedRows = {}

registerCleanup(() => {
  const rows = created
  created = {}
  return rows
})

describe('archiving and restoring epics', async () => {
  await setupE2e()

  const seed = () => seedCardPage((rows) => {
    created = rows
  }, { prefix })
  const rowOf = async (projectId: string, number: number) =>
    (await database.select().from(card).where(and(eq(card.projectId, projectId), eq(card.number, number))))[0]!

  test('an epic with open issues asks first; archived, it is read-only, keeps its issues and restores from its page', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const [epic] = await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Big goal', type: 'epic' }).returning()
    await database.insert(card).values({ projectId, number: 2, rank: 2, title: 'Part one', epicId: epic!.id, statusId: await statusIdOf(database, projectId, 'in_progress'), backlogSection: 'refined' })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })

    await page.getByRole('button', { name: `Archive ${prefix}-1`, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: `Archive ${prefix}-1 Big goal?` })
    await dialog.waitFor()
    expect(await dialog.innerText()).toContain('1 issue in this epic is not done yet.')
    expect((await rowOf(projectId, 1)).archivedAt).toBeNull()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'detached' })
    expect((await rowOf(projectId, 1)).archivedAt).toBeNull()

    await page.getByRole('button', { name: `Archive ${prefix}-1`, exact: true }).click()
    await dialog.waitFor()
    await dialog.locator('[data-confirm-archive]').click()
    const banner = page.locator('[data-card-archived]')
    await banner.waitFor()
    expect(await banner.innerText()).toContain('Its issues keep their link.')
    expect((await rowOf(projectId, 1)).archivedAt).toBeInstanceOf(Date)
    const issue = await rowOf(projectId, 2)
    expect(issue).toMatchObject({ epicId: epic!.id, statusId: await statusIdOf(database, projectId, 'in_progress'), backlogSection: 'refined', archivedAt: null })
    expect(await page.locator('[data-card-archive]').count()).toBe(0)
    expect(await page.locator('[data-epic-issue-add]').count()).toBe(0)

    await banner.getByRole('button', { name: `Restore ${prefix}-1` }).click()
    await banner.waitFor({ state: 'detached' })
    expect((await rowOf(projectId, 1)).archivedAt).toBeNull()
    await page.locator('[data-timeline-view="activity"]').click()
    const timeline = page.locator('[data-card-detail]')
    await expect.poll(() => timeline.innerText()).toContain('restored this epic')
    expect(await timeline.innerText()).toContain('archived this epic')
  })

  test('the archive announcement offers keyboard Undo and preserves epic links', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const [epic] = await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Big goal', type: 'epic' }).returning()
    await database.insert(card).values({ projectId, number: 2, rank: 2, title: 'Part one', epicId: epic!.id, statusId: await statusIdOf(database, projectId, 'done') })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })

    await page.getByRole('button', { name: `Archive ${prefix}-1`, exact: true }).click()
    const announcement = page.locator('[role="alert"][aria-live]').filter({ hasText: `Archived ${prefix}-1 Big goal` })
    await expect.poll(() => announcement.textContent()).toContain('Undo')
    expect((await rowOf(projectId, 1)).archivedAt).toBeInstanceOf(Date)

    const undo = page.getByRole('button', { name: 'Undo', exact: true })
    await page.keyboard.press('F8')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    expect(await undo.evaluate(button => button === document.activeElement)).toBe(true)
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await rowOf(projectId, 1)).archivedAt).toBeNull()
    expect((await rowOf(projectId, 2)).epicId).toBe(epic!.id)
    // A success toast says so with an icon, not with colour alone.
    await expect.poll(() => page.locator('li .i-tabler\\:circle-check').count()).toBe(1)
  })

  test('the epics page hides archived epics until Show archived, and an archived epic is not offered to issues', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const [live, gone] = await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Live goal', type: 'epic' },
      { projectId, number: 2, rank: 2, title: 'Done goal', type: 'epic', archivedAt: new Date() }
    ]).returning()
    await database.insert(card).values([
      { projectId, number: 3, rank: 3, title: 'Linked', epicId: gone!.id, statusId: await statusIdOf(database, projectId, 'done') },
      { projectId, number: 4, rank: 4, title: 'Free' }
    ])
    expect(live).toBeDefined()

    await page.goto(new URL(`/projects/${projectId}/epics`, page.url()).href, { waitUntil: 'hydration' })
    const list = page.locator('[data-epic-list]')
    await list.waitFor()
    expect(await list.locator(`[data-epic="${prefix}-1"]`).count()).toBe(1)
    expect(await list.locator(`[data-epic="${prefix}-2"]`).count()).toBe(0)

    // Off, the track is the theme's switch colour, not the white of a card.
    const track = page.getByRole('switch', { name: 'Show archived' })
    await expect.poll(() => track.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(138, 133, 123)')
    await page.getByRole('switch', { name: 'Show archived' }).click()
    const row = list.locator(`[data-epic="${prefix}-2"]`)
    await row.waitFor()
    expect(await row.locator('[data-epic-archived]').innerText()).toBe('Archived')
    await row.getByRole('button').first().click()
    await row.getByRole('button', { name: `Restore ${prefix}-2` }).click()
    await expect.poll(async () => (await rowOf(projectId, 2)).archivedAt).toBeNull()

    // Archive it again straight from the row: the epic is finished, so no confirmation.
    await row.getByRole('button', { name: `Archive ${prefix}-2` }).click()
    await expect.poll(async () => (await rowOf(projectId, 2)).archivedAt).toBeInstanceOf(Date)

    // The issue menu offers only live epics, and an issue already linked keeps showing its archived epic.
    await page.goto(new URL(`/cards/${prefix}-4`, page.url()).href, { waitUntil: 'hydration' })
    await page.locator('[data-epic-trigger]').click()
    await page.getByRole('menuitemcheckbox', { name: `${prefix}-1 Live goal` }).waitFor()
    expect(await page.getByRole('menuitemcheckbox', { name: `${prefix}-2 Done goal` }).count()).toBe(0)
    await page.keyboard.press('Escape')
    const refused = await page.context().request.fetch(new URL(`/api/v1/cards/${prefix}-4/epic`, page.url()).href, { method: 'patch', data: { epicKey: `${prefix}-2` } })
    expect(refused.status()).toBe(422)

    await page.goto(new URL(`/cards/${prefix}-3`, page.url()).href, { waitUntil: 'hydration' })
    expect(await page.locator('[data-epic-trigger]').innerText()).toContain('Done goal')
  })
})
