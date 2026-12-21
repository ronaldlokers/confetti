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

describe('archiving and restoring issues', async () => {
  await setupE2e()

  const seed = () => seedCardPage((rows) => {
    created = rows
  }, { prefix })
  const archivedAt = async (projectId: string, number: number) =>
    (await database.select({ archivedAt: card.archivedAt }).from(card).where(and(eq(card.projectId, projectId), eq(card.number, number))))[0]?.archivedAt

  test('deleting a started issue offers Archive first; the archived card is read-only until restored', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const [issue] = await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Started work', statusId: await statusIdOf(database, projectId, 'in_progress'), backlogSection: 'refined' }).returning()
    await database.insert(card).values({ projectId, number: 2, rank: 2, title: 'Done step', type: 'task', statusId: await statusIdOf(database, projectId, 'done'), parentCardId: issue!.id })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })

    await page.getByRole('button', { name: `Delete ${prefix}-1`, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: `${prefix}-1 has work in it` })
    await dialog.waitFor()
    expect(await dialog.innerText()).toContain('Deleting removes the issue and its task for good.')
    expect(await dialog.getByRole('button', { name: 'Delete permanently' }).isVisible()).toBe(true)
    // It opens on Archive, so Enter alone archives.
    const archive = dialog.locator('[data-delete-archive]')
    await expect.poll(() => archive.evaluate(element => element === document.activeElement)).toBe(true)
    await page.keyboard.press('Enter')
    await dialog.waitFor({ state: 'detached' })

    const banner = page.locator('[data-card-archived]')
    await banner.waitFor()
    expect(await banner.innerText()).toMatch(/Archived .+ by Project Owner/)
    expect(await archivedAt(projectId, 1)).toBeInstanceOf(Date)
    expect(await archivedAt(projectId, 2)).toBeInstanceOf(Date)

    // Read-only: no Archive or Reopen, disabled fields and tasks, no comment box, the title does not open for editing.
    expect(await page.locator('[data-card-archive]').count()).toBe(0)
    expect(await page.locator('[data-status-button]').isDisabled()).toBe(true)
    expect(await page.locator('[data-task-status]').isDisabled()).toBe(true)
    await page.getByRole('heading', { level: 1, name: 'Started work' }).click()
    expect(await page.locator('[data-card-detail] h1').count()).toBe(1)
    // Once the comments view has loaded (its empty text shows), there is still no comment box.
    await page.locator('[data-timeline-view="comments"]').click()
    await page.getByText('No comments yet.', { exact: true }).waitFor()
    expect(await page.locator('[data-comment-composer]').count()).toBe(0)
    const patch = await page.context().request.fetch(new URL(`/api/v1/cards/${prefix}-1`, page.url()).href, { method: 'patch', data: { title: 'Sneaky' } })
    expect(patch.status()).toBe(409)

    await banner.getByRole('button', { name: `Restore ${prefix}-1` }).click()
    await banner.waitFor({ state: 'detached' })
    await expect.poll(() => page.locator('[data-status-button]').isEnabled()).toBe(true)
    expect(await archivedAt(projectId, 1)).toBeNull()
    expect(await archivedAt(projectId, 2)).toBeNull()

    await page.locator('[data-timeline-view="activity"]').click()
    const timeline = page.locator('[data-card-detail]')
    await expect.poll(() => timeline.innerText()).toContain('restored this issue')
    expect(await timeline.innerText()).toContain('archived this issue')
  })

  test('an issue never started gets the plain delete dialog', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Not started' })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })

    await page.getByRole('button', { name: `Delete ${prefix}-1`, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    expect(await dialog.getByRole('heading').innerText()).toBe(`Delete ${prefix}-1 Not started?`)
    expect(await dialog.locator('[data-delete-archive]').count()).toBe(0)
    expect(await dialog.innerText()).toContain('This can\'t be undone.')
  })

  test('an issue archived from the backlog panel shows under the Archived filter and is restored to its section', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Keep me', backlogSection: 'refined' },
      { projectId, number: 2, rank: 2, title: 'Put away', backlogSection: 'refined' }
    ])
    await page.goto(new URL(`/projects/${projectId}/backlog?card=${prefix}-2`, page.url()).href, { waitUntil: 'hydration' })

    await page.getByRole('button', { name: `Archive ${prefix}-2`, exact: true }).click()
    await page.locator('[data-card-archived]').waitFor()
    const list = page.locator('[data-backlog-list]')
    await expect.poll(() => list.innerText()).not.toContain('Put away')
    expect(await list.innerText()).toContain('Keep me')

    await page.getByRole('button', { name: 'Close card details' }).click()
    await expect.poll(() => page.url()).not.toContain('card=')
    await page.locator('[data-label-filter]').click()
    await page.locator('[data-archived-filter] input').check()
    await page.keyboard.press('Escape')
    const archived = page.locator('[data-archived-list]')
    await expect.poll(() => archived.locator('[data-archived-card]').count()).toBe(1)
    expect(await archived.locator(`[data-archived-card="${prefix}-2"]`).innerText()).toContain('Put away')
    expect(await page.locator('[data-filter-chip="Archived"]').isVisible()).toBe(true)
    expect(await page.locator('[data-filter-showing]').innerText()).toBe('Showing 1 archived card')

    await archived.getByRole('button', { name: `Restore ${prefix}-2` }).click()
    await expect.poll(() => archived.locator('[data-archived-card]').count()).toBe(0)
    expect(await archivedAt(projectId, 2)).toBeNull()

    await page.locator('[data-filter-clear]').click()
    const refined = page.locator('[data-backlog-section="refined"]')
    await expect.poll(() => refined.innerText()).toContain('Put away')
  })

  test('Undo in the archive toast restores the issue with its status, section and rank', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    await database.insert(card).values({ projectId, number: 1, rank: 7, title: 'Slip', statusId: await statusIdOf(database, projectId, 'in_progress'), backlogSection: 'refined' })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })

    await page.getByRole('button', { name: `Archive ${prefix}-1`, exact: true }).click()
    await page.locator('[data-card-archived]').waitFor()
    expect(await archivedAt(projectId, 1)).toBeInstanceOf(Date)

    const undo = page.getByRole('button', { name: 'Undo' })
    await expect.poll(() => undo.count()).toBe(1)
    await undo.click()
    await expect.poll(() => archivedAt(projectId, 1)).toBeNull()
    const [row] = await database.select().from(card).where(and(eq(card.projectId, projectId), eq(card.number, 1)))
    expect([row!.statusId, row!.backlogSection, row!.rank]).toEqual([await statusIdOf(database, projectId, 'in_progress'), 'refined', 7])
  })
})
