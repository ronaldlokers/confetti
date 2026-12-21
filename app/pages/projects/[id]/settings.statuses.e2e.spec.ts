import { setupE2e } from '~~/test/e2e'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { projectStatus } from '~~/server/database/schema/project-status'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(`/projects/${projectId}/settings?tab=statuses`, page.url()).href, { waitUntil: 'hydration' })
  return { page, projectId }
}

const stored = async (projectId: string) =>
  (await database.select({ name: projectStatus.name, category: projectStatus.category }).from(projectStatus)
    .where(eq(projectStatus.projectId, projectId)).orderBy(asc(projectStatus.position)))
    .map(item => `${item.name}:${item.category}`)

describe('managing statuses in project settings', { timeout: 120_000 }, async () => {
  await setupE2e()

  test('adds a status last, refuses a name that is taken ignoring case, and renames by keyboard', async () => {
    const { page, projectId } = await seed()
    expect(await page.getByRole('heading', { name: 'Statuses', level: 1 }).isVisible()).toBe(true)

    await page.locator('[data-status-new-category]').selectOption('in_progress')
    await page.locator('[data-status-new-name]').fill('In Review')
    await page.locator('[data-status-create-submit]').click()
    await expect.poll(() => stored(projectId)).toEqual(['To Do:todo', 'In Progress:in_progress', 'Done:done', 'In Review:in_progress'])

    await page.locator('[data-status-new-name]').fill('in review')
    await page.locator('[data-status-create-submit]').click()
    await expect.poll(() => page.locator('[data-status-new-name-error]').textContent())
      .toBe('A status named “in review” already exists. Pick another name.')

    const name = page.getByLabel('Name of In Review')
    await name.fill('Review')
    await name.press('Enter')
    await expect.poll(() => stored(projectId)).toContain('Review:in_progress')

    await page.getByLabel('Name of Review').fill('to do')
    await page.getByLabel('Name of Review').press('Enter')
    await expect.poll(() => page.locator('[data-status-name-error]').allTextContents())
      .toContain('A status named “to do” already exists. Pick another name.')
    expect(await stored(projectId)).toContain('Review:in_progress')
  })

  test('saves a reorder made by dragging a status', async () => {
    const { page, projectId } = await seed()
    await page.getByRole('button', { name: 'Reorder Done' }).dragTo(page.getByRole('button', { name: 'Reorder To Do' }))
    await expect.poll(() => stored(projectId)).toEqual(['Done:done', 'To Do:todo', 'In Progress:in_progress'])
    await reloadPage(page)
    await expect.poll(() => page.getByLabel(/^Name of /).evaluateAll(els => els.map(el => (el as HTMLInputElement).value)))
      .toEqual(['Done', 'To Do', 'In Progress'])
  })

  test('reorders with the keyboard, and refuses to leave the project without a done status', async () => {
    const { page, projectId } = await seed()

    const grip = page.getByRole('button', { name: 'Reorder Done' })
    await grip.focus()
    await grip.press('Space')
    await expect.poll(() => page.locator('[data-status-announce]').textContent()).toContain('picked up, position 3 of 3')
    await grip.press('ArrowUp')
    await grip.press('Space')
    await expect.poll(() => stored(projectId)).toEqual(['To Do:todo', 'Done:done', 'In Progress:in_progress'])

    // Escape drops nothing.
    await grip.press('Space')
    await grip.press('ArrowUp')
    await grip.press('Escape')
    await waitForIdle(page)
    expect(await stored(projectId)).toEqual(['To Do:todo', 'Done:done', 'In Progress:in_progress'])

    await page.getByLabel('Category of Done').selectOption('in_progress')
    await expect.poll(() => page.getByText('A project needs at least one done status.', { exact: true }).first().isVisible()).toBe(true)
    expect(await stored(projectId)).toContain('Done:done')
    await page.getByLabel('Category of In Progress').selectOption('todo')
    await expect.poll(() => stored(projectId)).toContain('In Progress:todo')
  })

  test('deleting a status in use asks where its cards go, and moves them', async () => {
    const { page, projectId } = await seed()
    const [, inProgress, done] = (await database.select().from(projectStatus)
      .where(eq(projectStatus.projectId, projectId)).orderBy(asc(projectStatus.position))) as [unknown, typeof projectStatus.$inferSelect, typeof projectStatus.$inferSelect]
    await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Work', backlogSection: 'inbox', statusId: inProgress.id })
    await reloadPage(page)
    expect(await page.locator(`[data-status-row="${inProgress.id}"] [data-status-count]`).textContent()).toBe('1 card')

    await page.getByRole('button', { name: 'Delete In Progress' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Move its cards to').selectOption({ label: 'Done' })
    await dialog.getByRole('button', { name: 'Move 1 card and delete' }).click()

    await expect.poll(() => stored(projectId)).toEqual(['To Do:todo', 'Done:done'])
    const [moved] = await database.select({ statusId: card.statusId }).from(card).where(eq(card.projectId, projectId))
    expect(moved!.statusId).toBe(done.id)
  })
})
