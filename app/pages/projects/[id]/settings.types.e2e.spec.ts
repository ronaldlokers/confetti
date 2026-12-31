import { setupE2e } from '~~/test/e2e'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { cardType } from '~~/server/database/schema/card-type'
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

async function seed(viewport = { width: 1280, height: 900 }) {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  await page.setViewportSize(viewport)
  await page.goto(new URL(`/projects/${projectId}/settings?tab=types`, page.url()).href, { waitUntil: 'hydration' })
  return { page, projectId }
}

const types = (projectId: string) =>
  database.select().from(cardType).where(eq(cardType.projectId, projectId)).orderBy(asc(cardType.position))
const byName = async (projectId: string, name: string) => (await types(projectId)).find(type => type.name === name)!
const names = async (projectId: string, level: 'issue' | 'task' | 'epic') =>
  (await types(projectId)).filter(type => type.level === level).map(type => type.name)

describe('managing card types in project settings', { timeout: 120_000 }, async () => {
  await setupE2e()

  test('creates a type from the dialog, and refuses a name that is taken', async () => {
    const { page, projectId } = await seed()
    await page.locator('[data-card-type-new]').click()
    const dialog = page.getByRole('dialog')
    await dialog.locator('[data-card-type-create-submit]').click()
    await expect.poll(() => dialog.locator('[data-card-type-error="pluralName"]').textContent()).toBe('Enter a name.')

    await dialog.getByLabel('Name', { exact: true }).fill('Chore')
    await dialog.getByLabel('Plural name').fill('Chores')
    await dialog.getByText('Steps in a card').click()
    await dialog.locator('[data-card-type-more-icons]').click()
    await page.getByRole('button', { name: 'phone', exact: true }).click()
    await dialog.locator('[data-label-swatch-option="teal"]').click()
    await dialog.getByLabel('Description').fill('Small jobs')
    await dialog.locator('[data-card-type-create-submit]').click()
    await dialog.waitFor({ state: 'hidden' })
    expect(await byName(projectId, 'Chore')).toMatchObject({ level: 'task', pluralName: 'Chores', icon: 'phone', color: 'teal', description: 'Small jobs' })
    await expect.poll(() => page.locator('[data-card-type-level="task"] [data-card-type-name]').allTextContents()).toContain('Chore')

    await page.locator('[data-card-type-new]').click()
    await dialog.getByLabel('Name', { exact: true }).fill('chore')
    await dialog.getByLabel('Plural name').fill('More chores')
    await dialog.locator('[data-card-type-create-submit]').click()
    await expect.poll(() => dialog.locator('[data-card-type-error="name"]').textContent())
      .toBe('A card type named “chore” already exists. Pick another name.')
  })

  test('edits a type on its own view and keeps it after a reload', async () => {
    const { page, projectId } = await seed()
    await page.getByRole('link', { name: 'Edit Bug' }).click()
    await page.locator('[data-card-type-edit]').waitFor()
    await page.getByLabel('Name', { exact: true }).fill('Defect')
    await reloadPage(page)
    // Unsaved input is gone, the view is still the one of this type.
    expect(await page.getByLabel('Name', { exact: true }).inputValue()).toBe('Bug')
    await page.getByLabel('Name', { exact: true }).fill('Defect')
    await page.getByLabel('Plural name').fill('Defects')
    await page.locator('[data-card-type-save]').click()
    await page.locator('[data-card-types]').waitFor()
    expect(await byName(projectId, 'Defect')).toMatchObject({ pluralName: 'Defects', level: 'issue' })
    await expect.poll(() => page.locator('[data-card-type-name]').allTextContents()).toContain('Defect')
  })

  test('archives, restores and deletes, offering delete only for unused types', async () => {
    const { page, projectId } = await seed()
    const bug = await byName(projectId, 'Bug')
    await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Work', backlogSection: 'inbox', typeId: bug.id, type: 'issue' })
    await reloadPage(page)
    expect(await page.getByRole('button', { name: 'Archive Bug' }).count()).toBe(1)
    expect(await page.getByRole('button', { name: 'Delete Bug' }).count()).toBe(0)

    await page.getByRole('button', { name: 'Archive Bug' }).click()
    await page.getByRole('button', { name: /^Archived/ }).click()
    await expect.poll(async () => (await byName(projectId, 'Bug')).archivedAt).not.toBeNull()
    expect(await page.getByRole('button', { name: 'Delete Bug' }).count()).toBe(0)
    await page.getByRole('button', { name: 'Restore Bug' }).click()
    await expect.poll(async () => (await byName(projectId, 'Bug')).archivedAt).toBeNull()

    await page.getByRole('button', { name: 'Delete Story' }).click()
    await page.locator('[data-card-type-delete-confirm]').click()
    await expect.poll(() => names(projectId, 'issue')).not.toContain('Story')
  })

  test('keeps the last type of a level', async () => {
    const { page, projectId } = await seed()
    const [only, ...others] = (await types(projectId)).filter(type => type.level === 'task')
    expect(others).toEqual([])
    await page.getByRole('button', { name: `Archive ${only!.name}` }).click()
    await expect.poll(() => page.getByText('A project needs at least one Steps card type.', { exact: true }).first().isVisible()).toBe(true)
    expect((await byName(projectId, only!.name)).archivedAt).toBeNull()
  })

  test('saves a reorder within a level, by drag and by keyboard', async () => {
    const { page, projectId } = await seed()
    const before = await names(projectId, 'issue')
    const [first, second] = before as [string, string]
    const epics = await names(projectId, 'epic')

    await page.getByRole('button', { name: `Reorder ${second}` }).dragTo(page.getByRole('button', { name: `Reorder ${first}` }))
    await expect.poll(async () => (await names(projectId, 'issue')).slice(0, 2)).toEqual([second, first])
    await waitForIdle(page)

    const grip = page.getByRole('button', { name: `Reorder ${second}` })
    await grip.focus()
    await grip.press('Space')
    await expect.poll(() => page.locator('[data-card-type-announce]').textContent()).toContain(`picked up, position 1 of ${before.length}`)
    await grip.press('ArrowDown')
    await grip.press('Space')
    await expect.poll(() => names(projectId, 'issue')).toEqual(before)
    expect(await names(projectId, 'epic')).toEqual(epics)
  })

  test('puts the row actions in a menu on a phone', async () => {
    const { page, projectId } = await seed({ width: 390, height: 844 })
    expect(await page.getByRole('link', { name: 'Edit Bug' }).isVisible()).toBe(false)
    await page.getByRole('button', { name: 'More for Bug' }).click()
    await page.getByRole('menuitem', { name: 'Archive' }).click()
    await expect.poll(async () => (await byName(projectId, 'Bug')).archivedAt).not.toBeNull()
  })

  test('requires an epic for a type: saved in settings, asked for by inline create', async () => {
    const { page, projectId } = await seed()
    await page.getByRole('link', { name: 'Edit Issue' }).click()
    const parent = page.locator('[data-card-type-parent]')
    await parent.getByRole('switch').click()
    await page.locator('[data-card-type-save]').click()
    await page.locator('[data-card-types]').waitFor()
    expect(await byName(projectId, 'Issue')).toMatchObject({ parentRequired: true, parentTypeIds: null })

    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(page)
    const inline = page.locator('[data-inline-create]').first()
    await inline.getByRole('button').click()
    await inline.getByLabel('Title').fill('Needs a parent')
    await inline.getByLabel('Title').press('Enter')
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.count()).toBe(1)
    expect(await dialog.getByLabel('Title').inputValue()).toBe('Needs a parent')
    await dialog.getByRole('button', { name: 'Create card' }).click()
    await expect.poll(() => dialog.getByText('Choose an epic.').isVisible()).toBe(true)
  })
})
