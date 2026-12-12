/// <reference types="node" />
import { env } from 'node:process'

import { createPage, waitForHydration } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { and, eq, or, sql } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import type { CardBacklogSection } from '#shared/constants/card'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
let projectId: string | undefined
let userId: string | undefined
let email: string | undefined

afterEach(async () => {
  const createdProjectId = projectId
  const createdUserId = userId
  projectId = undefined
  userId = undefined

  if (createdProjectId || createdUserId) {
    await database.transaction(async (transaction) => {
      await transaction.execute(sql`set local session_replication_role = replica`)
      await transaction
        .delete(domainEvent)
        .where(or(
          createdProjectId ? eq(domainEvent.projectId, createdProjectId) : undefined,
          createdUserId ? eq(domainEvent.actorId, createdUserId) : undefined
        ))
      if (createdProjectId) {
        await transaction.delete(card).where(eq(card.projectId, createdProjectId))
        await transaction.delete(project).where(eq(project.id, createdProjectId))
      }
    })
  }

  if (email) {
    await database.delete(user).where(eq(user.email, email))
    email = undefined
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('project page', async () => {
  await setupE2e()

  async function openBacklog(sections: Array<[CardBacklogSection]>) {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values(sections.map(([backlogSection], index) => ({
      projectId: createdProject.id,
      number: index + 1,
      rank: index + 1,
      title: `Card ${index + 1}`,
      backlogSection
    })))
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(new URL(`/projects/${createdProject.id}/backlog`, page.url()).href)
    await waitForHydration(page, page.url(), 'hydration')
    return page
  }

  test('shows the subtask icon in its own backlog column only while the issue has subtasks', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Release checklist' },
      { projectId, number: 2, rank: 2, title: 'No subtasks here' }
    ])

    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href)
    const title = page.locator('[data-card-key="CF-1"]')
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
    await page.reload()
    await expect.poll(() => icon.isVisible()).toBe(true)
    const emptySubtaskCell = page.locator('[data-card-key="CF-2"]')
      .locator('xpath=ancestor::td/following-sibling::td[1]')
    expect((await emptySubtaskCell.innerText()).trim()).toBe('')
    await title.click()
    await page.getByRole('button', { name: 'More actions for CF-3' }).click()
    await page.getByRole('menuitem', { name: 'Delete CF-3' }).click()
    await expect.poll(() => icon.count()).toBe(0)
  })

  test('shows the backlog sections, rows, boundary dividers and side panel in the redesign', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    const [epic] = await database.insert(card)
      .values({ projectId, number: 9, rank: 9, title: 'Launch plan', type: 'epic' })
      .returning()
    if (!epic) throw new Error('Epic was not returned')
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'With epic', backlogSection: 'ready', epicId: epic.id },
      { projectId, number: 2, rank: 2, title: 'Without epic', backlogSection: 'ready', status: 'in_progress' },
      { projectId, number: 3, rank: 3, title: 'Refined one', backlogSection: 'refined' },
      { projectId, number: 4, rank: 4, title: 'Refined two', backlogSection: 'refined' },
      { projectId, number: 5, rank: 5, title: 'In the inbox', backlogSection: 'inbox' }
    ])

    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href)
    const backlog = page.locator('[data-backlog-list]')
    await expect.poll(
      () => backlog.locator('[data-backlog-section] [role="heading"]').allTextContents()
    ).toEqual(['Ready', 'Refined', 'Inbox'])
    await expect.poll(
      () => backlog.locator('[data-backlog-boundary]').evaluateAll(
        dividers => dividers.map(divider => divider.getAttribute('data-backlog-boundary'))
      )
    ).toEqual(['ready-refined', 'refined-inbox'])
    expect(await backlog.locator('[data-backlog-boundary] [data-boundary-handle]').count()).toBe(2)

    await expect.poll(
      () => backlog.locator('[data-card-row]').evaluateAll(rows => rows.map(row => ({
        handles: row.querySelectorAll('[data-row-handle]').length,
        before: ((row.querySelector('[data-row-handle]')?.compareDocumentPosition(row.querySelector('[data-key-prefix]')!) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      })))
    ).toEqual(Array.from({ length: 5 }, () => ({ handles: 1, before: true })))

    const withEpic = backlog.locator('[data-card-row="CF-1"]').locator('xpath=ancestor::tr')
    const withoutEpic = backlog.locator('[data-card-row="CF-2"]').locator('xpath=ancestor::tr')
    await expect.poll(() => withEpic.locator('[data-key-prefix]').textContent()).toBe('CF')
    await expect.poll(
      () => withEpic.locator('[data-card-row]').getByText('CF-1', { exact: true }).count()
    ).toBe(1)
    await expect.poll(() => withEpic.locator('[data-card-epic]').textContent()).toBe('Launch plan')
    await expect.poll(
      () => withEpic.locator('[data-status-icon]').getAttribute('data-status-icon')
    ).toBe('todo')
    await expect.poll(
      () => withoutEpic.locator('[data-status-icon]').getAttribute('data-status-icon')
    ).toBe('in_progress')
    expect(await withoutEpic.locator('[data-card-epic]').count()).toBe(0)

    // Geometry from the design: 45px rows (44 + hairline), title 96px from the row edge, 8px around dividers.
    const rowBox = (await withEpic.boundingBox())!
    expect(Math.round(rowBox.height)).toBe(45)
    // The status pill keeps the design's 10px inset from the row's right edge.
    const pillBox = (await withEpic.locator('[data-status-pill]').boundingBox())!
    expect(Math.round(rowBox.x + rowBox.width - (pillBox.x + pillBox.width))).toBe(10)
    const titleBox = (await withEpic.locator('a[data-card-key]').boundingBox())!
    expect(Math.round(titleBox.x - rowBox.x)).toBe(96)
    const sectionBox = (await backlog.locator('[data-backlog-section="ready"]').boundingBox())!
    const dividerBox = (await backlog.locator('[data-backlog-boundary="ready-refined"]').boundingBox())!
    expect(Math.round(dividerBox.y - (sectionBox.y + sectionBox.height))).toBe(8)
    expect(Math.round(dividerBox.height)).toBe(24)
    expect(await backlog.getByText('No epic').count()).toBe(0)

    // Drag the Ready/Refined divider straight down across the first refined row, like a user would.
    const handle = backlog.locator('[data-backlog-boundary="ready-refined"] [data-boundary-handle]')
    const handleBox = await handle.boundingBox()
    const target = await backlog.locator('[data-card-row="CF-3"]').boundingBox()
    if (!handleBox || !target) throw new Error('Drag points are not visible')
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
    await page.mouse.down()
    // Grabbing the divider without crossing a row would move nothing, so no preview line or "0 cards" pill shows.
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2 + 3, { steps: 3 })
    await expect.poll(() => backlog.locator('[data-boundary-preview]').count()).toBe(0)
    expect(await backlog.locator('[data-boundary-count]').count()).toBe(0)
    await page.mouse.move(handleBox.x + handleBox.width / 2, target.y + target.height / 2 + 4, { steps: 15 })
    await expect.poll(() => backlog.locator('[data-boundary-count]').allTextContents()).toEqual(['1 card'])
    // Mid-drag, exactly the rows that will cross the boundary are tinted.
    const rowStyle = (key: string) => backlog.locator(`[data-card-row="${key}"]`).locator('xpath=ancestor::tr').getAttribute('style')
    await expect.poll(() => rowStyle('CF-3')).toContain('--cf-wash')
    for (const key of ['CF-1', 'CF-2', 'CF-4', 'CF-5']) {
      expect(await rowStyle(key) ?? '').not.toContain('background-color')
    }
    await page.mouse.up()
    await expect.poll(
      () => backlog.locator('[data-backlog-section="ready"] [data-card-key]').evaluateAll(
        links => links.map(link => link.getAttribute('data-card-key'))
      )
    ).toEqual(['CF-1', 'CF-2', 'CF-3'])
    await expect.poll(
      () => backlog.locator('[data-backlog-section="refined"] [data-card-key]').evaluateAll(
        links => links.map(link => link.getAttribute('data-card-key'))
      )
    ).toEqual(['CF-4'])

    await backlog.getByRole('link', { name: /CF-1: With epic/ }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe('CF-1')
    const panel = page.getByRole('dialog')
    await expect.poll(() => panel.getByRole('link', { name: 'Open page' }).getAttribute('href')).toBe('/cards/CF-1')
    await expect.poll(
      () => panel.locator('header [data-key-prefix]').locator('xpath=..').textContent()
    ).toBe('CF-1')
    await expect.poll(
      () => panel.locator('[data-card-detail] [data-status-pill]').getAttribute('data-status-pill')
    ).toBe('todo')
  })

  test('opens the card in a slideover over the full-width backlog and keeps status labels on one line', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      {
        projectId,
        number: 1,
        rank: 1,
        title: 'A very long card title that has to shrink so the status label next to it keeps fitting on one line',
        backlogSection: 'ready',
        status: 'in_progress'
      }
    ])

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href)
    const list = page.locator('[data-backlog-list]')
    const listWidth = async () => Math.round((await list.boundingBox())?.width ?? 0)
    const link = list.locator('a[data-card-key="CF-1"]')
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
    ).toBe('CF-1')
    expect(await listWidth()).toBe(closedWidth)

    await link.click()
    await page.getByRole('button', { name: 'Close card details' }).click()
    await expect.poll(() => dialog.count()).toBe(0)

    await page.setViewportSize({ width: 800, height: 800 })
    const label = list.locator('[data-status-pill="in_progress"] [data-status-label]')
    await expect.poll(() => label.evaluate(el => Math.round(el.getBoundingClientRect().height))).toBeLessThan(20)
  })

  test('edits a row title by clicking the title of the open card', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'First ready', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Second ready', backlogSection: 'ready' }
    ])
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href)
    const list = page.locator('[data-backlog-list]')
    const editor = list.locator('[data-card-row="CF-1"] textarea')

    // The first click opens the card; there is no separate edit button in the row.
    await list.locator('a[data-card-key="CF-1"]').click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe('CF-1')
    expect(await editor.count()).toBe(0)
    expect(await list.getByRole('button', { name: /edit/i }).count()).toBe(0)

    // Clicking the open card's title starts editing it.
    await list.locator('a[data-card-key="CF-1"]').click()
    await expect.poll(() => editor.inputValue()).toBe('First ready')
    await editor.fill('First renamed')
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/cards/CF-1') && response.request().method() === 'PATCH'),
      editor.press('Enter')
    ])
    await expect.poll(() => list.locator('a[data-card-key="CF-1"]').textContent()).toContain('First renamed')
    // Editing never follows the title link to the card page.
    await page.waitForLoadState('networkidle')
    expect(new URL(page.url()).pathname).toBe(`/projects/${projectId}/backlog`)

    // Enter on the open card's focused title edits too; on another card it only opens that card.
    await list.locator('a[data-card-key="CF-1"]').focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => editor.count()).toBe(1)
    await editor.press('Escape')
    await expect.poll(() => editor.count()).toBe(0)
    await list.locator('a[data-card-key="CF-2"]').focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe('CF-2')
    expect(await list.locator('[data-card-row="CF-2"] textarea').count()).toBe(0)

    await page.reload()
    await expect.poll(() => list.locator('a[data-card-key="CF-1"]').textContent()).toContain('First renamed')
  })

  test('docks the card panel next to the list when the page body is wide enough', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'First ready', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Second ready', backlogSection: 'ready' },
      { projectId, number: 3, rank: 3, title: 'Third ready', backlogSection: 'ready' }
    ])
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href)
    const list = page.locator('[data-backlog-list]')
    const docked = page.locator('[data-card-panel-docked]')
    await list.locator('a[data-card-key="CF-1"]').click()
    await expect.poll(() => docked.count()).toBe(1)
    expect(await page.getByRole('dialog').count()).toBe(0)
    const listBox = (await list.boundingBox())!
    const panelBox = (await docked.boundingBox())!
    expect(listBox.x + listBox.width).toBeLessThanOrEqual(panelBox.x)
    expect(Math.round(panelBox.width)).toBe(440)

    // The list stays interactive: another row switches the open card.
    await list.locator('a[data-card-key="CF-2"]').click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe('CF-2')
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
    ).toBe('CF-2')
  })

  test('shows a drop zone in empty sections and moves a dragged card into it', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'First ready', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Second ready', backlogSection: 'ready' },
      { projectId, number: 3, rank: 3, title: 'Third ready', backlogSection: 'ready' }
    ])

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href)
    const backlog = page.locator('[data-backlog-list]')
    const refined = backlog.locator('[data-backlog-section="refined"]')
    const inbox = backlog.locator('[data-backlog-section="inbox"]')
    await expect.poll(() => backlog.locator('[data-section-empty]').count()).toBe(2)
    await expect.poll(() => refined.locator('[data-section-empty]').textContent())
      .toBe('Nothing refined yet. Drag issues here.')
    await expect.poll(() => inbox.locator('[data-section-empty]').textContent()).toBe('Inbox is empty.')
    expect(await refined.locator('[data-card-row]').count()).toBe(0)
    expect(await refined.getByText('0', { exact: true }).isVisible()).toBe(true)
    // An empty section shows only the dashed box: no hairline above it, and the create control never has one.
    const hairlines = (section: typeof refined) => section.evaluate(el => [
      getComputedStyle(el.querySelector('[data-section-body]')!).borderTopWidth,
      getComputedStyle(el.querySelector('[data-inline-create]')!).borderTopWidth
    ])
    expect(await hairlines(refined)).toEqual(['0px', '0px'])
    expect(await hairlines(backlog.locator('[data-backlog-section="ready"]'))).toEqual(['1px', '0px'])

    // Create control: a quiet "+ Add issue" button that becomes a field in place; Escape and an empty blur close it.
    const addIssue = refined.getByRole('button', { name: 'Create issue in Refined' })
    expect((await addIssue.textContent())?.trim()).toBe('Add issue')
    expect(Math.round((await addIssue.boundingBox())!.height)).toBe(30)
    await addIssue.click()
    const field = refined.locator('[data-inline-create-field]')
    await expect.poll(() => field.count()).toBe(1)
    expect(Math.round((await field.boundingBox())!.height)).toBe(40)
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Title')
    await page.keyboard.press('Escape')
    await expect.poll(() => field.count()).toBe(0)
    await addIssue.click()
    await expect.poll(() => field.count()).toBe(1)
    await field.locator('input').blur()
    await expect.poll(() => field.count()).toBe(0)

    const from = await backlog.locator('[data-card-row="CF-2"]').boundingBox()
    const zone = await refined.locator('[data-section-empty]').boundingBox()
    if (!from || !zone) throw new Error('Drag points are not visible')
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 8, from.y + from.height / 2 + 8)
    await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2, { steps: 20 })
    await expect.poll(() => refined.locator('[data-section-empty]').getAttribute('class')).toContain('border-primary')
    await page.mouse.up()

    const keys = (section: string) => backlog.locator(`[data-backlog-section="${section}"] [data-card-key]`)
      .evaluateAll(links => links.map(link => link.getAttribute('data-card-key')))
    await expect.poll(() => keys('refined')).toEqual(['CF-2'])
    await expect.poll(() => keys('ready')).toEqual(['CF-1', 'CF-3'])
    expect(await refined.locator('[data-section-empty]').count()).toBe(0)
    await page.reload()
    await expect.poll(() => keys('refined')).toEqual(['CF-2'])
    await expect.poll(() => backlog.locator('[data-section-empty]').count()).toBe(1)
  })

  test('reorders a card from its row handle with the arrow keys and has no row menu', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'First ready', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Second ready', backlogSection: 'ready' },
      { projectId, number: 3, rank: 3, title: 'Third ready', backlogSection: 'ready' }
    ])
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href)
    await waitForHydration(page, page.url(), 'hydration')
    const ready = page.locator('[data-backlog-section="ready"]')
    const order = () => ready.locator('[data-card-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    await expect.poll(order).toEqual(['CF-1', 'CF-2', 'CF-3'])
    expect(await page.getByRole('button', { name: /^(Move|More actions)/ }).count()).toBe(0)

    const handle = ready.getByRole('button', { name: 'Reorder CF-2' })
    expect(await handle.evaluate(el => el.tagName)).toBe('BUTTON')
    expect(await handle.getAttribute('aria-describedby')).toBe('backlog-reorder-hint')
    expect(await page.locator('#backlog-reorder-hint').textContent()).toContain('Space or Enter to pick up')
    await handle.click()
    await page.waitForTimeout(500)
    expect(new URL(page.url()).searchParams.has('card')).toBe(false)
    expect(await page.getByRole('dialog').count()).toBe(0)

    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(`${request.method()} ${request.url()}`)
    })
    const hint = page.locator('[data-keyboard-hint]')
    const focusedLabel = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))

    // Arrows do nothing until the handle is picked up.
    await handle.focus()
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(300)
    expect(await order()).toEqual(['CF-1', 'CF-2', 'CF-3'])
    expect(await hint.count()).toBe(0)

    await page.keyboard.press('Space')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving CF-2 in Ready, position 2 of 3.')
    const live = page.locator('[role="status"]:has([data-keyboard-hint])')
    expect(await live.getAttribute('aria-live')).toBe('assertive')
    expect(await hint.textContent()).toMatch(/to move\s*·\s*Enter\s*to drop\s*·\s*Esc\s*to cancel/)
    expect(await ready.locator('tr:has([data-card-row="CF-2"])').getAttribute('style')).toContain('--cf-tint')

    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual(['CF-1', 'CF-3', 'CF-2'])
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving CF-2 in Ready, position 3 of 3.')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect.poll(order).toEqual(['CF-2', 'CF-1', 'CF-3'])
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving CF-2 in Ready, position 1 of 3.')
    await expect.poll(focusedLabel).toBe('Reorder CF-2')
    await page.waitForTimeout(300)
    expect(writes).toEqual([])

    await page.keyboard.press('Enter')
    await expect.poll(() => writes.filter(write => write.startsWith('PATCH ') && write.includes('/position')).length).toBe(1)
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('CF-2 moved to Ready, position 1 of 3.')
    expect(await hint.locator('kbd').count()).toBe(0)
    await expect.poll(order).toEqual(['CF-2', 'CF-1', 'CF-3'])
    await expect.poll(focusedLabel).toBe('Reorder CF-2')
    await page.waitForTimeout(500)
    expect(writes.filter(write => write.startsWith('PATCH ') && write.includes('/position'))).toHaveLength(1)
    await expect.poll(() => hint.count(), { timeout: 8000 }).toBe(0)

    await page.reload()
    await waitForHydration(page, page.url(), 'hydration')
    await expect.poll(order).toEqual(['CF-2', 'CF-1', 'CF-3'])
  })

  test('cancels a keyboard row move with Escape or by leaving the handle without any request', { timeout: 60_000 }, async () => {
    const page = await openBacklog([['ready'], ['ready'], ['ready']])
    const ready = page.locator('[data-backlog-section="ready"]')
    const order = () => ready.locator('[data-card-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    const hint = page.locator('[data-keyboard-hint]')
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(request.url())
    })
    await expect.poll(order).toEqual(['CF-1', 'CF-2', 'CF-3'])

    await ready.getByRole('button', { name: 'Reorder CF-1' }).focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual(['CF-2', 'CF-3', 'CF-1'])
    await page.keyboard.press('Escape')
    await expect.poll(order).toEqual(['CF-1', 'CF-2', 'CF-3'])
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Move cancelled.')
    expect(await hint.locator('kbd').count()).toBe(0)
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Reorder CF-1')
    // A second Escape must not move anything: the move is over.
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(300)
    expect(await order()).toEqual(['CF-1', 'CF-2', 'CF-3'])

    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual(['CF-2', 'CF-1', 'CF-3'])
    await ready.getByRole('button', { name: 'Reorder CF-3' }).focus()
    await expect.poll(order).toEqual(['CF-1', 'CF-2', 'CF-3'])
    await expect.poll(() => hint.count()).toBe(0)
    expect(writes).toEqual([])
  })

  test('moves a card across section boundaries with the keyboard in one request', { timeout: 60_000 }, async () => {
    const page = await openBacklog([['ready'], ['ready'], ['refined'], ['inbox']])
    const section = (name: string) => page.locator(`[data-backlog-section="${name}"] [data-card-row]`)
      .evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    const hint = page.locator('[data-keyboard-hint]')
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().includes('/api/')) writes.push(request.url())
    })
    await expect.poll(() => section('refined')).toEqual(['CF-3'])

    await page.getByRole('button', { name: 'Reorder CF-2' }).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving CF-2 in Refined, position 1 of 2.')
    await expect.poll(() => section('refined')).toEqual(['CF-2', 'CF-3'])
    await expect.poll(() => section('ready')).toEqual(['CF-1'])
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving CF-2 in Inbox, position 1 of 2.')
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Reorder CF-2')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving CF-2 in Refined, position 2 of 2.')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving CF-2 in Refined, position 1 of 2.')
    await page.waitForTimeout(300)
    expect(writes).toEqual([])

    await page.keyboard.press('Enter')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('CF-2 moved to Refined, position 1 of 2.')
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Reorder CF-2')
    await expect.poll(() => writes.length).toBe(1)
    await page.waitForTimeout(500)
    expect(writes).toHaveLength(1)

    await page.reload()
    await waitForHydration(page, page.url(), 'hydration')
    await expect.poll(() => section('ready')).toEqual(['CF-1'])
    await expect.poll(() => section('refined')).toEqual(['CF-2', 'CF-3'])
    await expect.poll(() => section('inbox')).toEqual(['CF-4'])
  })

  test('picks up a section boundary with the keyboard, previews the cards and drops or cancels', { timeout: 60_000 }, async () => {
    const page = await openBacklog([['ready'], ['refined'], ['refined'], ['inbox']])
    const section = (name: string) => page.locator(`[data-backlog-section="${name}"] [data-card-row]`)
      .evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    const hint = page.locator('[data-keyboard-hint]')
    const counts = page.locator('[data-boundary-count]')
    const boundary = page.locator('[data-backlog-boundary="ready-refined"]')
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().includes('/api/')) writes.push(request.url())
    })
    await expect.poll(() => section('refined')).toEqual(['CF-2', 'CF-3'])
    expect(await boundary.getAttribute('aria-describedby')).toBe('backlog-boundary-hint')

    await boundary.focus()
    await page.keyboard.press('Space')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving boundary between Ready and Refined.')
    expect(await page.locator('[role="status"]:has([data-keyboard-hint])').getAttribute('aria-live')).toBe('assertive')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving boundary — 1 card from Refined to Ready.')
    await expect.poll(() => counts.allTextContents()).toEqual(['1 card'])
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving boundary — 2 cards from Refined to Ready.')
    await expect.poll(() => counts.allTextContents()).toEqual(['2 cards'])
    // Only the neighbouring section's cards can cross, so a third step stays put.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving boundary — 1 card from Ready to Refined.')
    await expect.poll(() => counts.allTextContents()).toEqual(['1 card'])
    await page.waitForTimeout(300)
    expect(writes).toEqual([])
    expect(await section('ready')).toEqual(['CF-1'])

    await page.keyboard.press('Escape')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Move cancelled.')
    await expect.poll(() => counts.count()).toBe(0)
    expect(await boundary.evaluate(el => document.activeElement === el)).toBe(true)

    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => counts.count()).toBe(1)
    await page.locator('[data-backlog-boundary="refined-inbox"]').focus()
    await expect.poll(() => counts.count()).toBe(0)
    await expect.poll(() => hint.count()).toBe(0)
    expect(writes).toEqual([])

    await boundary.focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Boundary moved — 2 cards from Refined to Ready.')
    await expect.poll(() => section('ready')).toEqual(['CF-1', 'CF-2', 'CF-3'])
    await expect.poll(() => writes.length).toBe(1)
    await page.waitForTimeout(500)
    expect(writes).toHaveLength(1)
    expect(await boundary.evaluate(el => document.activeElement === el)).toBe(true)

    await page.reload()
    await waitForHydration(page, page.url(), 'hydration')
    await expect.poll(() => section('ready')).toEqual(['CF-1', 'CF-2', 'CF-3'])
    await expect.poll(() => section('refined')).toEqual([])
  })

  test('moves a card to the top, up, down and bottom of its section from the card panel', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'First ready', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Second ready', backlogSection: 'ready' },
      { projectId, number: 3, rank: 3, title: 'Third ready', backlogSection: 'ready' }
    ])
    await database.insert(card).values({ projectId, number: 4, rank: 4, title: 'Fourth ready', backlogSection: 'ready' })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog?card=CF-2`, page.url()).href)
    const dialog = page.getByRole('dialog')
    const ready = page.locator('[data-backlog-section="ready"]')
    const order = () => ready.locator('[data-card-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    await expect.poll(order).toEqual(['CF-1', 'CF-2', 'CF-3', 'CF-4'])
    const move = dialog.getByRole('button', { name: 'Move CF-2' })
    await move.click()
    await page.getByRole('menuitem', { name: 'Move to top' }).click()
    await expect.poll(order).toEqual(['CF-2', 'CF-1', 'CF-3', 'CF-4'])

    await move.click()
    expect(await page.getByRole('menuitem', { name: 'Move to top' }).getAttribute('aria-disabled')).toBe('true')
    expect(await page.getByRole('menuitem', { name: 'Move up' }).getAttribute('aria-disabled')).toBe('true')
    await page.getByRole('menuitem', { name: 'Move down' }).click()
    await expect.poll(order).toEqual(['CF-1', 'CF-2', 'CF-3', 'CF-4'])

    await move.click()
    await page.getByRole('menuitem', { name: 'Move to bottom' }).click()
    await expect.poll(order).toEqual(['CF-1', 'CF-3', 'CF-4', 'CF-2'])

    await move.click()
    expect(await page.getByRole('menuitem', { name: 'Move to bottom' }).getAttribute('aria-disabled')).toBe('true')
    expect(await page.getByRole('menuitem', { name: 'Move down' }).getAttribute('aria-disabled')).toBe('true')
    await page.getByRole('menuitem', { name: 'Move up' }).click()
    await expect.poll(order).toEqual(['CF-1', 'CF-3', 'CF-2', 'CF-4'])
    await move.click()
    await page.getByRole('menuitem', { name: 'Move to top' }).click()
    await expect.poll(order).toEqual(['CF-2', 'CF-1', 'CF-3', 'CF-4'])

    await page.reload()
    await expect.poll(order).toEqual(['CF-2', 'CF-1', 'CF-3', 'CF-4'])
  })

  test('shows the card panel fields, description box and task list as designed', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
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
    await page.goto(new URL(`/projects/${projectId}/backlog?card=CF-1`, page.url()).href)
    const dialog = page.getByRole('dialog')
    const tasks = dialog.locator('[data-card-tasks]')
    await tasks.waitFor()

    // Epic: only the dot and title are shown; the value itself opens the picker.
    const trigger = dialog.getByRole('button', { name: 'Change epic' })
    await expect.poll(() => trigger.textContent()).toContain('Launch plan')
    expect(await dialog.locator('select').count()).toBe(0)
    await trigger.press('Enter')
    await expect.poll(() => page.getByRole('menuitemcheckbox', { name: 'CF-9 Launch plan' }).getAttribute('aria-checked')).toBe('true')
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
    await expect.poll(() => row.locator('[data-task-key]').textContent()).toBe('CF-10')
    await expect.poll(() => row.locator('[data-task-status]').getAttribute('data-task-status')).toBe('todo')
    await expect.poll(() => tasks.getByText('0 of 1', { exact: true }).count()).toBe(1)
    const rowBox = (await row.boundingBox())!
    expect(Math.round(rowBox.height)).toBe(38)
    expect(await tasks.locator('ol').evaluate(el => getComputedStyle(el).borderTopLeftRadius)).toBe('12px')
    // A task uses the same status icon as the backlog and board, in a 24px target.
    const taskIcon = () => row.locator('[data-task-status]').evaluate(el => el.querySelector('[data-status-icon]')?.getAttribute('data-status-icon') ?? null)
    expect(await taskIcon()).toBe('todo')
    const statusButton = (await row.getByRole('button', { name: 'Change the status of CF-10' }).boundingBox())!
    expect([Math.round(statusButton.width), Math.round(statusButton.height)]).toEqual([24, 24])
    await row.getByRole('button', { name: 'Change the status of CF-10' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'In progress' }).click()
    await expect.poll(taskIcon).toBe('in_progress')
    await row.getByRole('button', { name: 'Change the status of CF-10' }).click()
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

  test('reorders subtasks by dragging and keeps the order after reload', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    const [issue] = await database.insert(card)
      .values({ projectId, number: 1, rank: 1, title: 'Release checklist' })
      .returning()
    if (!issue) throw new Error('Issue was not returned')
    await database.insert(card).values([
      { projectId, number: 2, rank: 2, title: 'First task', type: 'task', parentCardId: issue.id },
      { projectId, number: 3, rank: 3, title: 'Second task', type: 'task', parentCardId: issue.id },
      { projectId, number: 4, rank: 4, title: 'Third task', type: 'task', parentCardId: issue.id }
    ])

    await page.goto(new URL(`/projects/${projectId}/backlog?card=CF-1`, page.url()).href)
    const list = page.getByRole('region', { name: 'Tasks' }).getByRole('list')
    const order = () => list.getByRole('link').allTextContents()
    await expect.poll(order).toEqual(['CF-2', 'CF-3', 'CF-4'])
    expect(await list.getByTitle('Drag to reorder CF-4').getAttribute('draggable', { timeout: 1500 })).toBe('true')
    const drag = async (source: string, target: string, edge: 'top' | 'bottom') => {
      const row = list.getByRole('listitem').filter({ has: page.getByRole('link', { name: target, exact: true }) })
      const box = await row.boundingBox()
      if (!box) throw new Error('Drop target is not visible')
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith(`/cards/${source}/tasks/position`) && response.request().method() === 'PATCH'),
        list.getByTitle(`Drag to reorder ${source}`).dragTo(row, {
          targetPosition: { x: 24, y: edge === 'top' ? 5 : box.height - 5 }
        })
      ])
      expect(response.ok()).toBe(true)
    }
    await drag('CF-4', 'CF-2', 'top')
    await expect.poll(order).toEqual(['CF-4', 'CF-2', 'CF-3'])
    await drag('CF-2', 'CF-3', 'bottom')
    await expect.poll(order).toEqual(['CF-4', 'CF-3', 'CF-2'])
    await page.reload()
    await expect.poll(order).toEqual(['CF-4', 'CF-3', 'CF-2'])
  })

  test('shows its workflow and creates a card', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount({ name: 'Project Owner' })
    email = account.email
    await loginTestAccount(page, account)

    const [owner] = await database
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, account.email))

    if (!owner) {
      throw new Error('Project owner was not found')
    }
    userId = owner.id

    const [created] = await database
      .insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning({ id: project.id })

    if (!created) {
      throw new Error('Project was not returned after creation')
    }

    projectId = created.id
    await database.insert(card).values([
      {
        projectId,
        number: 1,
        rank: 3,
        title: 'Ready later',
        backlogSection: 'ready'
      },
      {
        projectId,
        number: 2,
        rank: 1,
        title: 'Ready first',
        backlogSection: 'ready'
      },
      {
        projectId,
        number: 3,
        rank: 2,
        title: 'Refined work',
        backlogSection: 'refined',
        status: 'in_progress'
      },
      {
        projectId,
        number: 4,
        rank: 4,
        title: 'Completed work',
        status: 'done'
      }
    ])
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href)
    await waitForHydration(page, page.url(), 'hydration')

    await expect.poll(
      () => page.getByRole('heading', { name: 'Confetti', level: 1 }).isVisible()
    ).toBe(true)
    const sidebar = page.getByRole('navigation', { name: 'Main navigation' })
    await expect.poll(
      () => page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('listitem').allTextContents()
    ).toEqual(['Confetti', 'Backlog'])
    await expect.poll(
      () => sidebar.getByRole('link', { name: 'Backlog' }).getAttribute('aria-current')
    ).toBe('page')
    await expect.poll(
      () => sidebar.getByRole('link', { name: 'Board' }).getAttribute('aria-current')
    ).toBeNull()

    const backlog = page.locator('[data-backlog-list]')
    const ready = backlog.locator('[data-backlog-section="ready"]')
    const refined = backlog.locator('[data-backlog-section="refined"]')
    const inbox = backlog.locator('[data-backlog-section="inbox"]')

    await expect.poll(
      () => ready.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual(['CF-2: Ready first, To do', 'CF-1: Ready later, To do'])
    await expect.poll(
      () => ready.getByText('2', { exact: true }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => refined.getByText('In progress', { exact: true }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => ready.getByText('To do', { exact: true }).count()
    ).toBe(2)
    await expect.poll(
      () => inbox.getByText('0', { exact: true }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByText('Completed work').count()
    ).toBe(0)

    await sidebar.getByRole('link', { name: 'Board' }).click()
    const board = page.locator('[data-board-list]')
    await expect.poll(() => board.isVisible()).toBe(true)
    await expect.poll(() => page.locator('[data-backlog-list]').count()).toBe(0)
    await expect.poll(
      () => board.locator('[data-board-column="todo"] [data-board-card][draggable="true"]').evaluateAll(
        cards => cards.map(card => card.getAttribute('data-board-card'))
      )
    ).toEqual(['CF-2', 'CF-1'])
    await expect.poll(
      () => board.locator('[data-board-column="in_progress"] [data-board-card]').count()
    ).toBe(0)
    // Columns use the design "surface" and cards the "raised" tone, in both colour modes.
    const boardColours = () => board.evaluate((el) => {
      const column = el.querySelector('[data-board-column="todo"]')!
      const card = column.querySelector('[data-board-card]')!
      return [getComputedStyle(column).backgroundColor, getComputedStyle(card).backgroundColor]
    })
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(boardColours).toEqual(['rgb(21, 16, 51)', 'rgb(30, 24, 70)'])
    await page.screenshot({ path: '/tmp/claude-1000/s/596146021357/scratchpad/colour-shots/board-dark.png' })
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(boardColours).toEqual(['rgb(255, 255, 255)', 'rgb(241, 239, 248)'])
    await page.screenshot({ path: '/tmp/claude-1000/s/596146021357/scratchpad/colour-shots/board-light.png' })
    const fire = (selector: string, type: string) => board.locator(selector).evaluate(
      (el, eventType) => {
        const data = (window as unknown as { dragData?: DataTransfer }).dragData ??= new DataTransfer()
        el.dispatchEvent(new DragEvent(eventType, { bubbles: true, cancelable: true, dataTransfer: data }))
      },
      type
    )
    const slots = (selector: string) => board.locator(selector).evaluateAll(
      els => els.map(el => ({
        text: el.textContent?.trim(),
        next: el.nextElementSibling?.getAttribute('data-board-card') ?? null,
        hidden: el.getAttribute('aria-hidden')
      }))
    )
    await fire('[data-board-card="CF-1"]', 'dragstart')
    await fire('[data-board-card="CF-2"]', 'dragover')
    await expect.poll(() => slots('[data-board-drop-slot]')).toEqual([
      { text: 'Drop CF-1 here', next: 'CF-2', hidden: 'true' }
    ])
    await fire('[data-board-column="in_progress"]', 'dragover')
    await expect.poll(() => slots('[data-board-column="in_progress"] [data-board-drop-slot]')).toEqual([
      { text: 'Drop CF-1 here', next: null, hidden: 'true' }
    ])
    await expect.poll(() => board.locator('[data-board-drop-slot]').count()).toBe(1)
    await fire('[data-board-card="CF-1"]', 'dragend')
    await expect.poll(() => board.locator('[data-board-drop-slot]').count()).toBe(0)
    const columnTops = () => board.locator('[data-board-column]').evaluateAll(
      columns => columns.map(column => Math.round(column.getBoundingClientRect().top))
    )
    const ownerProjectId = created.id
    await database.insert(card).values(Array.from({ length: 25 }, (_, index) => ({
      projectId: ownerProjectId,
      number: 100 + index,
      rank: 100 + index,
      title: `Finished ${index}`,
      backlogSection: 'ready' as const,
      status: 'done' as const
    })))
    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href)
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect.poll(
      () => board.evaluate((el) => {
        let panel = el.parentElement
        while (panel && !['auto', 'scroll'].includes(getComputedStyle(panel).overflowY)) panel = panel.parentElement
        if (!panel) return 'no scrolling panel'
        const area = el.querySelector('[data-board-scroll]')!.getBoundingClientRect()
        const bottom = panel.getBoundingClientRect().bottom
        const done = el.querySelector('[data-board-column="done"]')!
        const doneList = done.querySelector('[data-board-cards]')!
        const todo = el.querySelector('[data-board-column="todo"]')!
        const doneGap = Math.round(bottom - done.getBoundingClientRect().bottom)
        const problems = []
        if (doneGap < 0 || doneGap > 24) problems.push(`full column gap ${doneGap}`)
        if (doneList.scrollHeight <= doneList.clientHeight || getComputedStyle(doneList).overflowY !== 'auto') problems.push('full column list does not scroll')
        if (todo.getBoundingClientRect().height >= area.height / 2) problems.push(`short column height ${todo.getBoundingClientRect().height} of ${area.height}`)
        if (panel.scrollHeight - panel.clientHeight > 1) problems.push(`page overflow ${panel.scrollHeight - panel.clientHeight}`)
        return problems.join('; ') || 'fits'
      })
    ).toBe('fits')
    await database.delete(card).where(and(eq(card.projectId, ownerProjectId), eq(card.status, 'done'), eq(card.backlogSection, 'ready')))
    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href)
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect.poll(async () => new Set(await columnTops()).size).toBe(1)
    await page.setViewportSize({ width: 800, height: 800 })
    await expect.poll(async () => new Set(await columnTops()).size).toBe(1)
    await expect.poll(
      () => board.locator('[data-board-column]').evaluateAll(
        columns => Math.min(...columns.map(column => column.getBoundingClientRect().width))
      )
    ).toBeGreaterThanOrEqual(280)
    await expect.poll(
      () => board.locator('[data-board-scroll]').evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).overflowX === 'auto')
    ).toBe(true)
    await page.setViewportSize({ width: 390, height: 800 })
    await expect.poll(async () => new Set(await columnTops()).size).toBe(3)
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect.poll(
      () => board.locator('[data-board-column="done"] h2').locator('xpath=..').locator('[data-status-icon]').getAttribute('data-status-icon')
    ).toBe('done')
    await expect.poll(
      () => board.locator('[data-board-column="todo"] h2').locator('xpath=..').locator('[data-status-icon]').getAttribute('data-status-icon')
    ).toBe('todo')
    await expect.poll(
      () => board.locator('[data-board-card="CF-2"] [data-card-key]').textContent()
    ).toBe('CF-2')
    await expect.poll(
      () => board.locator('[data-board-card="CF-2"] [data-card-epic]').count()
    ).toBe(0)
    await sidebar.getByRole('link', { name: 'Backlog' }).click()
    await expect.poll(() => backlog.isVisible()).toBe(true)

    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href)
    await expect.poll(() => page.locator('[data-board-list]').isVisible()).toBe(true)
    await expect.poll(() => page.locator('[data-backlog-list]').count()).toBe(0)
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href)
    await expect.poll(() => page.locator('[data-backlog-list]').isVisible()).toBe(true)

    const readySectionToggle = ready.getByRole('button', { name: /^Ready/ })
    await readySectionToggle.click()
    await expect.poll(
      () => ready.getByRole('link').first().isVisible()
    ).toBe(false)
    await readySectionToggle.click()
    await expect.poll(
      () => ready.getByRole('link').first().isVisible()
    ).toBe(true)

    const readyRefinedBoundary = page.locator('[data-backlog-boundary="ready-refined"]')
    const pressAndSettle = async (key: string) => {
      await page.keyboard.press('Space')
      await page.keyboard.press(key)
      const saved = page.waitForResponse(response => response.request().method() !== 'GET' && response.url().includes('/api/'))
      await page.keyboard.press('Enter')
      await saved
    }
    await readyRefinedBoundary.focus()
    await pressAndSettle('ArrowDown')
    await expect.poll(
      () => ready.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual([
      'CF-2: Ready first, To do',
      'CF-1: Ready later, To do',
      'CF-3: Refined work, In progress'
    ])

    await readyRefinedBoundary.focus()
    await pressAndSettle('ArrowUp')
    await expect.poll(
      () => refined.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual(['CF-3: Refined work, In progress'])

    await readyRefinedBoundary.focus()
    await pressAndSettle('ArrowDown')
    await expect.poll(
      () => ready.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual([
      'CF-2: Ready first, To do',
      'CF-1: Ready later, To do',
      'CF-3: Refined work, In progress'
    ])

    await readyRefinedBoundary.focus()
    await pressAndSettle('ArrowUp')
    await expect.poll(
      () => refined.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual(['CF-3: Refined work, In progress'])

    await inbox.getByRole('button', { name: 'Create issue in Inbox' }).click()
    await page.getByLabel('Title').fill('Inline card')
    await page.getByLabel('Title').press('Enter')

    await expect.poll(
      () => inbox.getByRole('link', { name: 'CF-5: Inline card, To do' }).isVisible()
    ).toBe(true)
    const createdCardLink = inbox.getByRole('link', { name: 'CF-5: Inline card, To do' })
    await expect.poll(() => createdCardLink.getAttribute('href')).toBe('/cards/CF-5')
    const createdCardRow = inbox.locator('[data-card-row="CF-5"]').locator('xpath=ancestor::tr')
    await expect.poll(() => createdCardRow.getAttribute('style')).toContain('background-color')
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}/backlog`)

    await createdCardRow.getByRole('button', { name: 'Change the status of CF-5' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'In progress' }).click()
    await expect.poll(
      () => inbox.getByRole('link', { name: 'CF-5: Inline card, In progress' }).isVisible()
    ).toBe(true)
    const [createdCard] = await database
      .select({
        number: card.number,
        title: card.title,
        description: card.description,
        backlogSection: card.backlogSection
      })
      .from(card)
      .where(and(eq(card.projectId, projectId), eq(card.number, 5)))

    expect(createdCard).toMatchObject({
      number: 5,
      title: 'Inline card',
      backlogSection: 'inbox'
    })

    await refined.locator('[data-card-row="CF-3"]').dragTo(
      ready.locator('[data-card-row="CF-2"]').first()
    )
    await expect.poll(
      () => ready.getByRole('link').first().getAttribute('aria-label')
    ).toBe('CF-3: Refined work, In progress')
    await expect.poll(
      () => refined.getByRole('link').count()
    ).toBe(0)

    await page.getByRole('link', { name: 'CF-5: Inline card, In progress' }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe('CF-5')
    const cardDetail = page.locator('[data-card-detail]')
    await expect.poll(() => cardDetail.getByText('Inline card', { exact: true }).isVisible()).toBe(true)
    const openPage = page.getByRole('dialog').getByRole('link', { name: 'Open page' })
    await expect.poll(() => openPage.getAttribute('href')).toBe('/cards/CF-5')
    await cardDetail.getByRole('heading', { name: 'Inline card', level: 1 }).click()
    await cardDetail.getByRole('textbox').fill('Updated from detail panel')
    await cardDetail.getByRole('button', { name: 'Confirm title' }).click()
    await expect.poll(
      () => cardDetail.getByRole('heading', { name: 'Updated from detail panel', level: 1 }).isVisible()
    ).toBe(true)
    await page.getByRole('button', { name: 'Close card details' }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBeNull()
    await expect.poll(
      () => inbox.getByRole('link', { name: 'CF-5: Updated from detail panel, In progress' }).isVisible()
    ).toBe(true)
    await page.getByRole('link', { name: 'CF-5: Updated from detail panel, In progress' }).click()
    await openPage.click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/cards/CF-5')

    // A card dropped in the gap above another card lands right there (cards 201-206 are this scenario's own).
    await database.insert(card).values([1, 2, 3, 4, 5, 6].map(index => ({
      projectId: created.id,
      number: 200 + index,
      rank: 200 + index,
      title: `Drop ${index}`,
      backlogSection: 'ready' as const,
      status: index > 4 ? 'in_progress' as const : 'todo' as const
    })))
    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href)
    const ownCards = (status: string) => page.locator(`[data-board-column="${status}"] [data-board-card]`)
      .evaluateAll(cards => cards.map(item => item.getAttribute('data-board-card')).filter(key => /^CF-2\d\d$/.test(key ?? '')))
    const move = async (source: string, target: string) => {
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith(`/cards/${source}/position`) && response.request().method() === 'PATCH'),
        (async () => {
          const centre = async (selector: string) => {
            await page.locator(selector).scrollIntoViewIfNeeded()
            const box = await page.locator(selector).boundingBox()
            if (!box) throw new Error(`${selector} is not visible`)
            return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
          }
          await page.locator(`[data-board-card="${target}"]`).scrollIntoViewIfNeeded()
          // Measured before the drag, so the point is "the gap just above the target" in the slot-free layout.
          const over = await page.locator(`[data-board-card="${target}"]`).boundingBox()
          if (!over) throw new Error(`${target} is not visible`)
          const from = await centre(`[data-board-card="${source}"]`)
          await page.mouse.move(from.x, from.y)
          await page.mouse.down()
          await page.mouse.move(from.x + 8, from.y + 8)
          // Drag straight over other cards and release in that gap, like a user would.
          await page.mouse.move(over.x + over.width / 2, over.y - 4, { steps: 20 })
          await page.locator('[data-board-drop-slot]').waitFor()
          await page.mouse.up()
        })()
      ])
      expect(response.ok()).toBe(true)
    }
    await expect.poll(() => ownCards('todo')).toEqual(['CF-201', 'CF-202', 'CF-203', 'CF-204'])
    await page.waitForLoadState('networkidle')

    await move('CF-205', 'CF-202')
    await expect.poll(() => ownCards('todo')).toEqual(['CF-201', 'CF-205', 'CF-202', 'CF-203', 'CF-204'])
    await expect.poll(() => ownCards('in_progress')).toEqual(['CF-206'])

    await move('CF-201', 'CF-203')
    await expect.poll(() => ownCards('todo')).toEqual(['CF-205', 'CF-202', 'CF-201', 'CF-203', 'CF-204'])

    await page.reload()
    await expect.poll(() => ownCards('todo')).toEqual(['CF-205', 'CF-202', 'CF-201', 'CF-203', 'CF-204'])
  })

  test('lays the backlog out as two-line rows on a phone and keeps opening and reordering working', { timeout: 60_000 }, async () => {
    const page = await openBacklog([['ready'], ['ready'], ['ready'], ['inbox']])
    await database.update(card).set({
      title: 'A card with a very long title that has to truncate on a phone screen',
      status: 'in_progress'
    }).where(and(eq(card.projectId, projectId!), eq(card.number, 1)))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await waitForHydration(page, page.url(), 'hydration')

    const ready = page.locator('[data-backlog-section="ready"]')
    const row = ready.locator('tr:has([data-card-row="CF-1"])')
    await expect.poll(() => row.isVisible()).toBe(true)
    const boxOf = async (selector: string) => (await row.locator(selector).first().boundingBox())!
    const key = await boxOf('[data-key-prefix]')
    const pill = await boxOf('[data-status-pill]')
    const title = await boxOf('[data-card-key="CF-1"]')
    // Key and status share the first line, the title sits below them.
    expect(Math.abs(key.y - pill.y)).toBeLessThan(16)
    expect(title.y).toBeGreaterThanOrEqual(key.y + key.height)
    expect(title.y).toBeGreaterThanOrEqual(pill.y + pill.height)
    expect(pill.x + pill.width).toBeLessThanOrEqual(390)
    expect(title.x + title.width).toBeLessThanOrEqual(390)
    expect(await row.locator('[data-status-label]').textContent()).toBe('In progress')
    expect((await boxOf('[data-status-label]')).width).toBeGreaterThan(20)
    // Sections stay: a header with a count per section.
    for (const section of ['ready', 'refined', 'inbox']) {
      expect(await page.locator(`[data-backlog-section="${section}"] button[aria-expanded]`).first().isVisible()).toBe(true)
    }
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    await expect.poll(overflow).toBeLessThanOrEqual(0)
    const rightmost = () => page.locator('[data-backlog-list]').evaluate(list => Math.max(...[...list.querySelectorAll('*')].map(child => child.getBoundingClientRect().right)))
    await expect.poll(rightmost).toBeLessThanOrEqual(390)

    // Keyboard reordering still works from the handle.
    const order = () => ready.locator('[data-card-row]').evaluateAll(rows => rows.map(r => r.getAttribute('data-card-row')))
    await expect.poll(order).toEqual(['CF-1', 'CF-2', 'CF-3'])
    const handle = ready.getByRole('button', { name: 'Reorder CF-1' })
    expect(await handle.isVisible()).toBe(true)
    await handle.focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual(['CF-2', 'CF-1', 'CF-3'])
    const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/position'))
    await page.keyboard.press('Enter')
    await saved
    await expect.poll(order).toEqual(['CF-2', 'CF-1', 'CF-3'])

    // Tapping a title opens the card.
    await page.locator('[data-card-key="CF-3"]').click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe('CF-3')
    await expect.poll(() => page.getByRole('dialog').isVisible()).toBe(true)
  })
})
