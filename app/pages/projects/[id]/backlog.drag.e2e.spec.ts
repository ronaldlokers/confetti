import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { resolveMainTypeId } from '#server/services/cards/card-type'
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

describe('backlog drag and drop', async () => {
  await setupE2e()

  test('shows the backlog sections, rows, boundary dividers and side panel in the redesign', { timeout: 60_000 }, async () => {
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
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'With epic', typeId: await resolveMainTypeId(database, projectId, { kind: 'story' }), backlogSection: 'ready', epicId: epic.id },
      { projectId, number: 2, rank: 2, title: 'Without epic', backlogSection: 'ready', statusId: await statusIdOf(database, projectId, 'in_progress') },
      { projectId, number: 3, rank: 3, title: 'Refined one', backlogSection: 'refined' },
      { projectId, number: 4, rank: 4, title: 'Refined two', backlogSection: 'refined' },
      { projectId, number: 5, rank: 5, title: 'In the inbox', backlogSection: 'inbox' }
    ])

    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    const backlog = page.locator('[data-backlog-list]')
    await expect.poll(
      () => backlog.locator('[data-backlog-section] [data-section-title]').allTextContents()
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

    const withEpic = backlog.locator(`[data-card-row="${prefix}-1"]`).locator('xpath=ancestor::tr')
    const withoutEpic = backlog.locator(`[data-card-row="${prefix}-2"]`).locator('xpath=ancestor::tr')
    await expect.poll(() => withEpic.locator('[data-key-prefix]').textContent()).toBe(prefix)
    await expect.poll(
      () => withEpic.locator('[data-card-row]').getByText(`${prefix}-1`, { exact: true }).count()
    ).toBe(1)
    await expect.poll(() => withEpic.locator('[data-card-epic]').textContent()).toBe('Launch plan')
    await expect.poll(
      () => withEpic.locator('[data-status-icon]').getAttribute('data-status-icon')
    ).toBe('todo')
    await expect.poll(
      () => withoutEpic.locator('[data-status-icon]').getAttribute('data-status-icon')
    ).toBe('in_progress')
    expect(await withoutEpic.locator('[data-card-epic]').count()).toBe(0)

    // Geometry from the design: 45px rows (44 + hairline), 10px gaps around the kind icon, 8px around dividers.
    const rowBox = (await withEpic.boundingBox())!
    expect(Math.round(rowBox.height)).toBe(45)
    // The status pill keeps the design's 10px inset from the row's right edge.
    const pillBox = (await withEpic.locator('[data-status-pill]').boundingBox())!
    expect(Math.round(rowBox.x + rowBox.width - (pillBox.x + pillBox.width))).toBe(10)
    const titleBox = (await withEpic.locator('a[data-card-key]').boundingBox())!
    const keyBox = (await withEpic.locator('[data-key-prefix]').locator('xpath=..').boundingBox())!
    const kindBox = (await withEpic.locator('[data-card-type-icon]').boundingBox())!
    expect(Math.round(kindBox.x - (keyBox.x + keyBox.width))).toBe(10)
    expect(Math.round(titleBox.x - (kindBox.x + kindBox.width))).toBe(10)
    const sectionBox = (await backlog.locator('[data-backlog-section="ready"]').boundingBox())!
    const dividerBox = (await backlog.locator('[data-backlog-boundary="ready-refined"]').boundingBox())!
    expect(Math.round(dividerBox.y - (sectionBox.y + sectionBox.height))).toBe(8)
    expect(Math.round(dividerBox.height)).toBe(24)
    expect(await backlog.getByText('No epic').count()).toBe(0)

    // Drag the Ready/Refined divider straight down across the first refined row, like a user would.
    const handle = backlog.locator('[data-backlog-boundary="ready-refined"] [data-boundary-handle]')
    const handleBox = await handle.boundingBox()
    const target = await backlog.locator(`[data-card-row="${prefix}-3"]`).boundingBox()
    if (!handleBox || !target) throw new Error('Drag points are not visible')
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
    await page.mouse.down()
    // Grabbing the divider without crossing a row would move nothing, so no preview line or "0 cards" pill shows.
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2 + 3, { steps: 3 })
    await expect.poll(() => backlog.locator('[data-boundary-preview]').count()).toBe(0)
    expect(await backlog.locator('[data-boundary-count]').count()).toBe(0)
    await page.mouse.move(handleBox.x + handleBox.width / 2, target.y + target.height / 2 + 4, { steps: 15 })
    await expect.poll(() => backlog.locator('[data-boundary-count]').allTextContents()).toEqual(['Move 1 card to Ready'])
    // Mid-drag, exactly the rows that will cross the boundary are tinted.
    const rowStyle = (key: string) => backlog.locator(`[data-card-row="${key}"]`).locator('xpath=ancestor::tr').getAttribute('style')
    await expect.poll(() => rowStyle(`${prefix}-3`)).toContain('--cf-wash')
    for (const key of [`${prefix}-1`, `${prefix}-2`, `${prefix}-4`, `${prefix}-5`]) {
      expect(await rowStyle(key) ?? '').not.toContain('background-color')
    }
    await page.mouse.up()
    await expect.poll(
      () => backlog.locator('[data-backlog-section="ready"] [data-card-key]').evaluateAll(
        links => links.map(link => link.getAttribute('data-card-key'))
      )
    ).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])
    await expect.poll(
      () => backlog.locator('[data-backlog-section="refined"] [data-card-key]').evaluateAll(
        links => links.map(link => link.getAttribute('data-card-key'))
      )
    ).toEqual([`${prefix}-4`])

    // Narrow enough for the slideover rather than the docked panel.
    await page.setViewportSize({ width: 1200, height: 900 })
    await backlog.getByRole('link', { name: new RegExp(`${prefix}-1: With epic`) }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe(`${prefix}-1`)
    const panel = page.getByRole('dialog')
    await expect.poll(() => panel.getByRole('link', { name: 'Open page' }).getAttribute('href')).toBe(`/cards/${prefix}-1`)
    await expect.poll(
      () => panel.locator('header [data-key-prefix]').locator('xpath=..').textContent()
    ).toBe(`${prefix}-1`)
    await expect.poll(
      () => panel.locator('[data-card-detail] [data-status-pill]').getAttribute('data-status-pill')
    ).toBe('todo')
  })

  test('shows a drop zone in empty sections and moves a dragged card into it', { timeout: 60_000 }, async () => {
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

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    const backlog = page.locator('[data-backlog-list]')
    const refined = backlog.locator('[data-backlog-section="refined"]')
    const inbox = backlog.locator('[data-backlog-section="inbox"]')
    await expect.poll(() => backlog.locator('[data-section-empty]').count()).toBe(2)
    await expect.poll(() => refined.locator('[data-section-empty]').textContent())
      .toBe('Refined is empty. Drag issues here.')
    await expect.poll(() => inbox.locator('[data-section-empty]').textContent()).toBe('Inbox is empty. Drag issues here.')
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
    const addIssue = refined.getByRole('button', { name: 'Add issue to Refined' })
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

    const from = await backlog.locator(`[data-card-row="${prefix}-2"]`).boundingBox()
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
    await expect.poll(() => keys('refined')).toEqual([`${prefix}-2`])
    await expect.poll(() => keys('ready')).toEqual([`${prefix}-1`, `${prefix}-3`])
    expect(await refined.locator('[data-section-empty]').count()).toBe(0)
    await reloadPage(page)
    await expect.poll(() => keys('refined')).toEqual([`${prefix}-2`])
    await expect.poll(() => backlog.locator('[data-section-empty]').count()).toBe(1)
  })

  test('reorders subtasks by dragging and keeps the order after reload', { timeout: 60_000 }, async () => {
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
    const [issue] = await database.insert(card)
      .values({ projectId, number: 1, rank: 1, title: 'Release checklist' })
      .returning()
    if (!issue) throw new Error('Issue was not returned')
    await database.insert(card).values([
      { projectId, number: 2, rank: 2, title: 'First task', type: 'task', parentCardId: issue.id },
      { projectId, number: 3, rank: 3, title: 'Second task', type: 'task', parentCardId: issue.id },
      { projectId, number: 4, rank: 4, title: 'Third task', type: 'task', parentCardId: issue.id }
    ])

    await page.goto(new URL(`/projects/${projectId}/backlog?card=${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const list = page.getByRole('region', { name: 'Tasks' }).getByRole('list')
    const order = () => list.getByRole('link').allTextContents()
    await list.waitFor()
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-3`, `${prefix}-4`])
    expect(await list.getByTitle(`Drag to reorder ${prefix}-4`).getAttribute('draggable', { timeout: 1500 })).toBe('true')
    const drag = async (source: string, target: string, edge: 'top' | 'bottom') => {
      const row = list.getByRole('listitem').filter({ has: page.getByRole('link', { name: target, exact: true }) })
      const box = await row.boundingBox()
      if (!box) throw new Error('Drop target is not visible')
      // Dragging is off while the last move saves, and its response arrives before the app has finished with it.
      await expect.poll(() => list.getByTitle(`Drag to reorder ${source}`).getAttribute('draggable')).toBe('true')
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith(`/cards/${source}/tasks/position`) && response.request().method() === 'PATCH'),
        list.getByTitle(`Drag to reorder ${source}`).dragTo(row, {
          targetPosition: { x: 24, y: edge === 'top' ? 5 : box.height - 5 }
        })
      ])
      expect(response.ok()).toBe(true)
    }
    await drag(`${prefix}-4`, `${prefix}-2`, 'top')
    await expect.poll(order).toEqual([`${prefix}-4`, `${prefix}-2`, `${prefix}-3`])
    await drag(`${prefix}-2`, `${prefix}-3`, 'bottom')
    await expect.poll(order).toEqual([`${prefix}-4`, `${prefix}-3`, `${prefix}-2`])
    await reloadPage(page)
    await list.waitFor()
    await expect.poll(order).toEqual([`${prefix}-4`, `${prefix}-3`, `${prefix}-2`])
  })
})
