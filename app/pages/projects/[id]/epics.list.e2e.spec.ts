import { themeColor, setupE2e } from '~~/test/e2e'
import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { database, registerCleanup } from '~~/test/e2e-cleanup'
import { createEpic } from '~~/test/helpers/epics-page'
import { createDefaultSections } from '#server/services/projects/sections'
import { type E2ePage, openPage, reloadPage } from '~~/test/helpers/page'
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

type TestPage = E2ePage

describe('project epics list', async () => {
  await setupE2e()

  async function seedProject(page: TestPage, withEpics: boolean) {
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix }).returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, createdProject!.id)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    if (withEpics) {
      const [board] = await database.insert(card).values([
        { projectId, number: 1, rank: 1, title: 'Board workflow', description: 'Make the board useful.', type: 'epic' },
        { projectId, number: 2, rank: 2, title: 'Empty epic', type: 'epic' }
      ]).returning()
      await database.insert(card).values([
        { projectId, number: 3, rank: 3, title: 'Render columns', epicId: board!.id, statusId: await statusIdOf(database, projectId, 'done') },
        { projectId, number: 4, rank: 4, title: 'Move with keyboard', epicId: board!.id, statusId: await statusIdOf(database, projectId, 'in_progress') },
        { projectId, number: 5, rank: 5, title: 'Drag and drop', epicId: board!.id },
        { projectId, number: 6, rank: 6, title: 'Change status', epicId: board!.id, statusId: await statusIdOf(database, projectId, 'done') },
        { projectId, number: 7, rank: 7, title: 'Unlinked issue', backlogSection: 'ready' }
      ])
    }
    await page.goto(new URL(`/projects/${projectId}/epics`, page.url()).href, { waitUntil: 'hydration' })
  }

  test('removes an issue from an expanded epic and updates its counts without a reload', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    await seedProject(page, true)
    const epic = page.locator(`[data-epic="${prefix}-1"]`)
    await epic.getByRole('button', { name: new RegExp(`${prefix}-1 Board workflow`) }).click()
    const panel = epic.locator('[data-epic-panel]')
    await panel.getByRole('link', { name: new RegExp(`${prefix}-5`) }).waitFor()
    expect(await epic.locator('[data-epic-count]').textContent()).toBe('2/4')

    await panel.getByRole('button', { name: `Remove ${prefix}-5 from the epic` }).click()
    await expect.poll(() => panel.getByRole('link', { name: new RegExp(`${prefix}-5`) }).count()).toBe(0)
    await expect.poll(() => epic.locator('[data-epic-count]').textContent()).toBe('2/3')
    await expect.poll(() => epic.locator('[data-epic-bar]').evaluate(el => (el as HTMLElement).style.width)).toMatch(/^66\.6/)
    await expect.poll(() => page.locator('[data-epics-summary]').textContent()).toBe('· 3 linked issues')
    await expect.poll(async () => {
      const [row] = await database.select({ epicId: card.epicId }).from(card)
        .where(and(eq(card.projectId, projectId!), eq(card.number, 5)))
      return row?.epicId
    }).toBeNull()
  })

  test('shows epic colour, progress from child issues and an expandable linked-issue list', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    await seedProject(page, true)
    const epic = page.locator(`[data-epic="${prefix}-1"]`)
    const toggle = epic.getByRole('button', { name: new RegExp(`${prefix}-1 Board workflow`) })
    await toggle.waitFor()

    expect(await page.getByRole('heading', { name: /2 epics/ }).count()).toBe(1)
    await expect.poll(() => page.locator('[data-epics-summary]').textContent()).toBe('· 4 linked issues')
    await expect.poll(() => epic.locator('[data-epic-dot]').evaluate(el => getComputedStyle(el).backgroundColor)).toBe(await themeColor(page, '--swatch-orange'))
    await expect.poll(() => page.locator(`[data-epic="${prefix}-2"] [data-epic-dot]`).evaluate(el => getComputedStyle(el).backgroundColor)).toBe(await themeColor(page, '--swatch-lime'))
    expect(await epic.locator('[data-epic-count]').textContent()).toBe('2/4')
    expect(await epic.locator('[data-epic-bar]').evaluate(el => (el as HTMLElement).style.width)).toBe('50%')
    expect(await epic.locator('[data-epic-in-progress]').allTextContents()).toEqual(['1 in progress'])
    expect(await epic.getByRole('img', { name: '2 of 4 issues done' }).count()).toBe(1)
    expect(await page.locator(`[data-epic="${prefix}-2"] [data-epic-count]`).textContent()).toBe('0/0')
    expect(await page.locator(`[data-epic="${prefix}-2"] [data-epic-bar]`).evaluate(el => (el as HTMLElement).style.width)).toBe('0%')

    // Collapsed by default; a click expands, Enter and Space toggle from the keyboard.
    expect(await toggle.getAttribute('aria-expanded')).toBe('false')
    expect(await epic.locator('[data-epic-panel]').count()).toBe(0)
    await toggle.click()
    await expect.poll(() => toggle.getAttribute('aria-expanded')).toBe('true')
    const panel = epic.locator('[data-epic-panel]')
    await expect.poll(() => panel.getByRole('link', { name: new RegExp(`${prefix}-3`) }).count()).toBe(1)
    expect(await toggle.getAttribute('aria-controls')).toBe(await panel.getAttribute('id'))
    await toggle.press('Enter')
    await expect.poll(() => toggle.getAttribute('aria-expanded')).toBe('false')
    expect(await epic.locator('[data-epic-panel]').count()).toBe(0)
    await toggle.press('Space')
    await expect.poll(() => toggle.getAttribute('aria-expanded')).toBe('true')

    await expect.poll(() => panel.getByText('Make the board useful.').count()).toBe(1)
    const rows = panel.getByRole('listitem').filter({ has: page.getByRole('link') })
    expect(await rows.count()).toBe(4)
    expect(await panel.getByRole('link', { name: new RegExp(`${prefix}-4`) }).getAttribute('href')).toBe(`/projects/${projectId}/epics?card=${prefix}-4`)
    expect(await panel.getByRole('link', { name: 'Open epic' }).getAttribute('href')).toBe(`/projects/${projectId}/epics?card=${prefix}-1`)

    // The embedded list has no card-page heading or progress and a labelled link button.
    expect(await panel.getByRole('heading').count()).toBe(0)
    expect(await panel.getByRole('button', { name: `Add issue to ${prefix}-1` }).textContent()).toContain('Link an issue')

    // Link an existing issue from the expanded epic; the row, count and bar follow.
    await panel.getByRole('button', { name: `Add issue to ${prefix}-1` }).click()
    await page.locator('[data-epic-issue-option]', { hasText: 'Unlinked issue' }).click()
    await expect.poll(() => panel.getByRole('link', { name: new RegExp(`${prefix}-7`) }).count()).toBe(1)
    await expect.poll(() => epic.locator('[data-epic-count]').textContent()).toBe('2/5')
    await expect.poll(() => epic.locator('[data-epic-bar]').evaluate(el => (el as HTMLElement).style.width)).toBe('40%')
    await page.keyboard.press('Escape')

    // Mobile: no sideways overflow with an epic expanded.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await expect.poll(() => panel.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(390)
    for (const key of [`${prefix}-1`, `${prefix}-2`]) {
      expect(await page.locator(`[data-epic="${key}"] [data-epic-progress]`).evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(390)
    }
  })

  test('shows an empty state when the project has no epics', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    await seedProject(page, false)
    await expect.poll(() => page.locator('[data-epics-empty]').allTextContents()).toEqual(['No epics yet. Use “New epic” to group related issues under one goal.'])
    expect(await page.locator('[data-epic-list]').count()).toBe(0)
    expect(await page.getByRole('heading', { name: 'No epics' }).count()).toBe(1)
    // The first epic can be created from the empty state.
    await createEpic(page, 'First epic')
    await expect.poll(() => page.locator('[data-epic-list]').getByRole('button', { name: /First epic/ }).count()).toBe(1)
    expect(await page.locator('[data-epics-empty]').count()).toBe(0)
  })

  test('creates epics from the New epic popover', { timeout: 90_000 }, async () => {
    const page = await openPage('/login')
    await seedProject(page, true)
    const trigger = page.getByRole('button', { name: 'New epic' })
    const menu = page.locator('[data-epic-create]')
    const title = page.getByRole('textbox', { name: 'Epic title' })
    const focusedIs = (selector: string) => page.evaluate(s => document.activeElement?.matches(s) ?? false, selector)

    // Opens anchored under the button, with the title focused.
    expect(await trigger.getAttribute('aria-expanded')).toBe('false')
    await trigger.click()
    await menu.waitFor()
    await expect.poll(() => trigger.getAttribute('aria-expanded')).toBe('true')
    await expect.poll(() => focusedIs('[data-epic-title]')).toBe(true)
    // The borderless title row draws no focus outline of its own.
    expect(await title.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('none')
    const offset = async () => {
      const [button, box] = await Promise.all([trigger.boundingBox(), menu.locator('xpath=..').boundingBox()])
      return { below: box!.y - (button!.y + button!.height) >= 0, right: Math.round(Math.abs(box!.x + box!.width - (button!.x + button!.width))) }
    }
    await expect.poll(offset).toEqual({ below: true, right: 0 })
    expect(await page.locator('[data-epic-create-option]').count()).toBe(0)

    // Escape closes without creating and focus returns to the button.
    await title.fill('Discarded')
    await page.keyboard.press('Escape')
    await expect.poll(() => menu.count()).toBe(0)
    await expect.poll(() => focusedIs('[data-epic-new]')).toBe(true)
    expect(await page.locator('[data-epic]').count()).toBe(2)

    // A failed create keeps the popover open, the text intact and shows an alert.
    await page.route('**/api/v1/projects/*/epics', route => route.request().method() === 'POST' ? route.fulfill({ status: 500, body: '{}' }) : route.continue())
    await trigger.click()
    await title.fill('Notifications')
    expect(await page.locator('[data-epic-create-option]').textContent()).toContain('Create epic “Notifications”')
    await page.keyboard.press('Enter')
    await expect.poll(() => page.locator('[data-epic-create-error][role=alert]').count()).toBe(1)
    expect(await title.inputValue()).toBe('Notifications')
    await page.unroute('**/api/v1/projects/*/epics')

    // Enter creates; the epic persists, is announced, and focus is back on the button.
    await title.press('Enter')
    await expect.poll(() => menu.count()).toBe(0)
    const created = page.locator(`[data-epic="${prefix}-8"]`)
    await expect.poll(() => created.getByRole('button', { name: new RegExp(`${prefix}-8 Notifications`) }).count()).toBe(1)
    await expect.poll(() => page.getByRole('status').textContent()).toBe(`Created ${prefix}-8 Notifications`)
    await expect.poll(() => focusedIs('[data-epic-new]')).toBe(true)
    await reloadPage(page)
    await expect.poll(() => page.locator(`[data-epic="${prefix}-8"]`).count()).toBe(1)

    // The description path creates with Ctrl+Enter and the text shows when the epic is expanded.
    await trigger.click()
    await title.fill('Reporting')
    await page.getByRole('button', { name: 'Add a description' }).click()
    await expect.poll(() => focusedIs('[data-epic-description]')).toBe(true)
    await page.locator('[data-epic-description]').fill('Weekly summary emails.')
    await page.keyboard.press('Control+Enter')
    await expect.poll(() => menu.count()).toBe(0)
    const reporting = page.locator(`[data-epic="${prefix}-9"]`)
    await reporting.getByRole('button', { name: new RegExp(`${prefix}-9 Reporting`) }).click()
    await expect.poll(() => reporting.getByText('Weekly summary emails.').count()).toBe(1)
  })

  test('keeps the New epic popover inside a phone viewport', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    await seedProject(page, true)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'New epic' }).click()
    const menu = page.locator('[data-epic-create]')
    await menu.waitFor()
    const box = await menu.locator('xpath=..').boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  })
})
