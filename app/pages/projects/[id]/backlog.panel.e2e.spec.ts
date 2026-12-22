import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { database, registerCleanup } from '~~/test/e2e-cleanup'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage, reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

let projectId: string | undefined
let userId: string | undefined
let email: string | undefined

registerCleanup(() => {
  const rows = { projectId, userId, email }
  projectId = undefined
  userId = undefined
  email = undefined
  return rows
})

describe('backlog panel', async () => {
  await setupE2e()

  test('shows the subtask icon in its own backlog column only while the issue has subtasks', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, createdProject!.id)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Release checklist' },
      { projectId, number: 2, rank: 2, title: 'No subtasks here' }
    ])

    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    const title = page.locator(`[data-card-key="${prefix}-1"]`)
    const subtaskCell = title.locator('xpath=ancestor::td/following-sibling::td[1]')
    const icon = subtaskCell.locator('[class*="subtask"]')
    await title.waitFor()
    expect(await icon.count()).toBe(0)
    await title.click()
    await page.getByRole('button', { name: 'Add subtask' }).click()
    await page.getByPlaceholder('Add a task').fill('Write release notes')
    await page.getByRole('button', { name: 'Add', exact: true }).last().click()
    await page.getByText('Write release notes', { exact: true }).waitFor()
    await expect.poll(() => icon.isVisible()).toBe(true)
    expect(await title.locator('[class*="subtask"]').count()).toBe(0)

    await page.getByRole('button', { name: 'Close card details' }).click()
    await page.waitForURL(url => !url.searchParams.has('card'))
    await reloadPage(page)
    await expect.poll(() => icon.isVisible()).toBe(true)
    const emptySubtaskCell = page.locator(`[data-card-key="${prefix}-2"]`)
      .locator('xpath=ancestor::td/following-sibling::td[1]')
    expect((await emptySubtaskCell.innerText()).trim()).toBe('')
    await title.click()
    await page.getByRole('button', { name: `More actions for ${prefix}-3` }).click()
    await page.getByRole('menuitem', { name: `Delete ${prefix}-3` }).click()
    await expect.poll(() => icon.count()).toBe(0)
  })

  test('aligns titles with different key lengths and hides the icon for unspecified issues', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning()
    await syncProjectOwners(database)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await createDefaultSections(database, projectId)
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Short key', backlogSection: 'ready' },
      { projectId, number: 1234, rank: 2, title: 'Long key', issueKind: 'bug', backlogSection: 'inbox' }
    ])

    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    const short = page.locator(`[data-card-key="${prefix}-1"]`)
    const long = page.locator(`[data-card-key="${prefix}-1234"]`)
    await long.waitFor()
    const row = page.locator(`[data-card-row="${prefix}-1"]`)
    await row.waitFor()
    expect(await row.locator('[data-card-kind-icon]').count()).toBe(0)
    // In different sections too, titles start at the same place, after the longest key.
    const [shortBox, longBox] = [await short.boundingBox(), await long.boundingBox()]
    expect(shortBox!.x).toBe(longBox!.x)
    const longKey = page.locator(`[data-card-row="${prefix}-1234"] [data-key-prefix]`)
    const keyBox = (await longKey.locator('xpath=..').boundingBox())!
    const icon = (await page.locator(`[data-card-row="${prefix}-1234"] [data-card-kind-icon]`).boundingBox())!
    expect(keyBox.x + keyBox.width).toBeLessThanOrEqual(icon.x)
    expect(icon.x + icon.width).toBeLessThanOrEqual(longBox!.x)
  })

  test('opens the card in a slideover over the full-width backlog and keeps status labels on one line', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, createdProject!.id)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      {
        projectId,
        number: 1,
        rank: 1,
        title: 'A very long card title that has to shrink so the status label next to it keeps fitting on one line',
        backlogSection: 'ready',
        statusId: await statusIdOf(database, projectId, 'in_progress')
      }
    ])

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    const list = page.locator('[data-backlog-list]')
    const listWidth = async () => Math.round((await list.boundingBox())?.width ?? 0)
    const link = list.locator(`a[data-card-key="${prefix}-1"]`)
    await link.waitFor()
    const closedWidth = await listWidth()
    expect(closedWidth).toBeGreaterThan(600)

    await link.click()
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.locator('[data-card-detail]').isVisible()).toBe(true)
    expect(await listWidth()).toBe(closedWidth)
    const dialogBox = await dialog.boundingBox()
    const listBox = await list.boundingBox()
    if (!dialogBox || !listBox) throw new Error('Layout boxes are not visible')
    expect(dialogBox.x).toBeLessThan(listBox.x + listBox.width)
    expect(Math.round(dialogBox.width)).toBe(440)

    await page.keyboard.press('Escape')
    await expect.poll(() => dialog.count()).toBe(0)
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBeNull()
    await expect.poll(
      () => page.evaluate(() => document.activeElement?.getAttribute('data-card-key'))
    ).toBe(`${prefix}-1`)
    expect(await listWidth()).toBe(closedWidth)

    await link.click()
    await page.getByRole('button', { name: 'Close card details' }).click()
    await expect.poll(() => dialog.count()).toBe(0)

    await page.setViewportSize({ width: 800, height: 800 })
    const label = list.locator('[data-status-pill="in_progress"] [data-status-label]')
    await expect.poll(() => label.evaluate(el => Math.round(el.getBoundingClientRect().height))).toBeLessThan(20)
  })

  test('edits a row title by clicking the title of the open card', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, createdProject!.id)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'First ready', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Second ready', backlogSection: 'ready' }
    ])
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    const list = page.locator('[data-backlog-list]')
    const editor = list.locator(`[data-card-row="${prefix}-1"] textarea`)

    // The first click opens the card; there is no separate edit button in the row.
    await list.locator(`a[data-card-key="${prefix}-1"]`).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe(`${prefix}-1`)
    expect(await editor.count()).toBe(0)
    expect(await list.getByRole('button', { name: /edit/i }).count()).toBe(0)

    // Clicking the open card's title starts editing it.
    await list.locator(`a[data-card-key="${prefix}-1"]`).click()
    await expect.poll(() => editor.inputValue()).toBe('First ready')
    await editor.fill('First renamed')
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith(`/cards/${prefix}-1`) && response.request().method() === 'PATCH'),
      editor.press('Enter')
    ])
    await expect.poll(() => list.locator(`a[data-card-key="${prefix}-1"]`).textContent()).toContain('First renamed')
    // Editing never follows the title link to the card page.
    await page.waitForLoadState('networkidle')
    expect(new URL(page.url()).pathname).toBe(`/projects/${projectId}/backlog`)

    // Enter on the open card's focused title edits too; on another card it only opens that card.
    await expect.poll(() => list.locator(`a[data-card-key="${prefix}-1"]:focus`).count()).toBe(1)
    await page.keyboard.press('Enter')
    await expect.poll(() => editor.count()).toBe(1)
    await editor.press('Escape')
    await expect.poll(() => editor.count()).toBe(0)
    await list.locator(`a[data-card-key="${prefix}-2"]`).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe(`${prefix}-2`)
    expect(await list.locator(`[data-card-row="${prefix}-2"] textarea`).count()).toBe(0)

    await reloadPage(page)
    await expect.poll(() => list.locator(`a[data-card-key="${prefix}-1"]`).textContent()).toContain('First renamed')
  })

  test('docks the card panel next to the list when the page body is wide enough', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, createdProject!.id)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'First ready', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Second ready', backlogSection: 'ready' },
      { projectId, number: 3, rank: 3, title: 'Third ready', backlogSection: 'ready' }
    ])
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    const list = page.locator('[data-backlog-list]')
    const docked = page.locator('[data-card-panel-docked]')
    await list.locator(`a[data-card-key="${prefix}-1"]`).click()
    await expect.poll(() => docked.count()).toBe(1)
    expect(await page.getByRole('dialog').count()).toBe(0)
    const listBox = (await list.boundingBox())!
    const panelBox = (await docked.boundingBox())!
    expect(listBox.x + listBox.width).toBeLessThanOrEqual(panelBox.x)
    expect(Math.round(panelBox.width)).toBe(440)

    // The list stays interactive: another row switches the open card.
    await list.locator(`a[data-card-key="${prefix}-2"]`).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe(`${prefix}-2`)
    await expect.poll(() => docked.locator('[data-card-detail] h1').textContent()).toContain('Second ready')

    // Narrowing the body turns the same open card into the slideover.
    await page.setViewportSize({ width: 1100, height: 900 })
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.locator('[data-card-detail] h1').textContent()).toContain('Second ready')
    expect(await docked.count()).toBe(0)
    await page.setViewportSize({ width: 1600, height: 900 })
    await docked.waitFor()
    expect(await dialog.count()).toBe(0)

    await page.keyboard.press('Escape')
    await expect.poll(() => docked.count()).toBe(0)
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBeNull()
    await expect.poll(
      () => page.evaluate(() => document.activeElement?.getAttribute('data-card-key'))
    ).toBe(`${prefix}-2`)
  })

  test('shows the card panel fields, description box and task list as designed', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, createdProject!.id)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    const [epic] = await database.insert(card)
      .values({ projectId, number: 9, rank: 9, title: 'Launch plan', type: 'epic' })
      .returning()
    if (!epic) throw new Error('Epic was not returned')
    await database.insert(card).values({
      projectId, number: 1, rank: 1, title: 'Panel card', backlogSection: 'ready', epicId: epic.id
    })

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog?card=${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const dialog = page.getByRole('dialog')
    const tasks = dialog.locator('[data-card-tasks]')
    await tasks.waitFor()

    // Epic: only the dot and title are shown; the value itself opens the picker.
    const trigger = dialog.getByRole('button', { name: 'Change epic' })
    await expect.poll(() => trigger.textContent()).toContain('Launch plan')
    expect(await dialog.locator('select').count()).toBe(0)
    // The trigger stays disabled while the epics load, and press(), unlike click(), does not wait for that.
    await expect.poll(() => trigger.isEnabled()).toBe(true)
    await trigger.press('Enter')
    await expect.poll(() => page.getByRole('menuitemcheckbox', { name: `${prefix}-9 Launch plan` }).getAttribute('aria-checked')).toBe('true')
    await page.keyboard.press('Escape')

    // Empty description box.
    const box = dialog.locator('[data-description-empty]')
    await expect.poll(() => box.textContent()).toContain('Add a description… Markdown supported')
    const style = await box.evaluate((el) => {
      const css = getComputedStyle(el)
      return [css.borderTopStyle, css.borderTopLeftRadius, css.paddingTop, css.paddingLeft, css.fontSize].join(' ')
    })
    expect(style).toBe('dashed 8px 12px 12px 13px')

    // Empty tasks: heading with the add button at its right, and the designed copy.
    const heading = tasks.getByRole('heading', { name: 'Tasks' })
    const addButton = tasks.getByRole('button', { name: 'Add subtask' })
    const headingBox = (await heading.boundingBox())!
    const addBox = (await addButton.boundingBox())!
    expect(addBox.x).toBeGreaterThan(headingBox.x + headingBox.width)
    expect(Math.abs((addBox.y + addBox.height / 2) - (headingBox.y + headingBox.height / 2))).toBeLessThan(6)
    await expect.poll(() => tasks.getByText('No tasks. Break the work down when it helps.').count()).toBe(1)

    // Add a task, check the designed row, then complete it.
    await addButton.click()
    await tasks.getByPlaceholder('Add a task').fill('Write release notes')
    await tasks.getByPlaceholder('Add a task').press('Enter')
    const row = tasks.locator('ol > li').first()
    await expect.poll(() => tasks.locator('ol > li').count()).toBe(1)
    await expect.poll(() => row.locator('[data-task-key]').textContent()).toBe(`${prefix}-10`)
    await expect.poll(() => row.locator('[data-task-status]').getAttribute('data-task-status')).toBe('todo')
    await expect.poll(() => tasks.getByText('0 of 1', { exact: true }).count()).toBe(1)
    const rowBox = (await row.boundingBox())!
    expect(Math.round(rowBox.height)).toBe(38)
    expect(await tasks.locator('ol').evaluate(el => getComputedStyle(el).borderTopLeftRadius)).toBe('12px')
    // A task uses the same status icon as the backlog and board, in a 24px target.
    const taskIcon = () => row.locator('[data-task-status]').evaluate(el => el.querySelector('[data-status-icon]')?.getAttribute('data-status-icon') ?? null)
    expect(await taskIcon()).toBe('todo')
    const statusButton = (await row.getByRole('button', { name: `Change the status of ${prefix}-10` }).boundingBox())!
    expect([Math.round(statusButton.width), Math.round(statusButton.height)]).toEqual([24, 24])
    await row.getByRole('button', { name: `Change the status of ${prefix}-10` }).click()
    await page.getByRole('menuitemcheckbox', { name: 'In progress' }).click()
    await expect.poll(taskIcon).toBe('in_progress')
    await row.getByRole('button', { name: `Change the status of ${prefix}-10` }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Done' }).click()
    await expect.poll(() => row.locator('[data-task-status]').getAttribute('data-task-status')).toBe('done')
    await expect.poll(taskIcon).toBe('done')
    await expect.poll(() => tasks.getByText('1 of 1', { exact: true }).count()).toBe(1)

    // Leaving the title field saves and ends the edit; Escape ends it without saving.
    const titleInput = row.locator('input')
    await row.getByRole('button', { name: 'Write release notes' }).click()
    await titleInput.fill('Write the release notes')
    await tasks.getByRole('heading', { name: 'Tasks' }).click()
    await expect.poll(() => titleInput.count()).toBe(0)
    await expect.poll(() => row.getByRole('button', { name: 'Write the release notes' }).count()).toBe(1)
    await row.getByRole('button', { name: 'Write the release notes' }).click()
    await titleInput.fill('Discarded title')
    await titleInput.press('Escape')
    await expect.poll(() => titleInput.count()).toBe(0)
    await page.waitForLoadState('networkidle')
    expect(await row.getByRole('button', { name: 'Write the release notes' }).count()).toBe(1)
  })
})
