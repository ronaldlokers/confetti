/// <reference types="node" />
import { env } from 'node:process'

import { setupE2e } from '~~/test/e2e'
import { and, eq, or, sql } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage, reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required for E2E tests')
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
      await transaction.delete(domainEvent).where(or(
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

async function openProject(path: 'backlog' | 'board' | 'epics') {
  const page = await openPage('/login')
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
  await database.insert(card).values({
    projectId, number: 1, rank: 1, title: 'Existing card', backlogSection: 'ready'
  })
  const url = new URL(`/projects/${projectId}/${path}`, page.url()).href
  await page.goto(url, { waitUntil: 'hydration' })
  return page
}

type TestPage = Awaited<ReturnType<typeof openProject>>

async function chooseKind(page: TestPage, kind: string) {
  const trigger = page.getByRole('button', { name: /^Kind(?:$|:)/ })
  await trigger.locator('[data-card-kind-icon]').waitFor()
  await trigger.click()
  await page.getByRole('menuitemradio', { name: 'Unspecified' }).locator('[data-card-kind-icon]').waitFor()
  const item = page.getByRole('menuitemradio', { name: kind })
  await item.click()
  await item.waitFor({ state: 'detached' })
}

async function choosePastDate(page: TestPage) {
  const calendar = page.locator('[data-due-calendar]')
  await calendar.waitFor()
  expect(await calendar.locator('th').allTextContents()).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  await calendar.getByRole('button', { name: 'Previous month' }).click()
  await calendar.getByText('15', { exact: true }).click()
  await calendar.waitFor({ state: 'hidden' })
}

async function choosePriority(page: TestPage, priority: string) {
  await page.getByRole('button', { name: /^Priority(?:$|:)/ }).click()
  const menu = page.getByRole('menu', { name: 'Priority' })
  await menu.waitFor()
  expect(await menu.getByRole('menuitemradio').allInnerTexts()).toEqual(['Urgent', 'High', 'Medium', 'Low', 'None'])
  const item = page.getByRole('menuitemradio', { name: priority, exact: true })
  await item.click()
  await item.waitFor({ state: 'detached' })
}

async function expectClosed(page: TestPage) {
  await page.getByRole('dialog').waitFor({ state: 'detached' })
}

describe('new issue button and shortcut', async () => {
  await setupE2e()

  test('single-key shortcuts can be disabled and enabled across reloads', { timeout: 60_000 }, async () => {
    const page = await openProject('backlog')
    const user = page.getByRole('button', { name: 'Confetti Tester' })
    const toggle = page.getByRole('switch', { name: 'Single-key shortcuts' })
    const hint = page.locator('[data-new-issue] kbd')
    await user.click()
    await page.getByRole('menuitem', { name: 'Account' }).click()
    expect(await toggle.getAttribute('aria-checked')).toBe('true')
    await toggle.click()
    await page.goBack()
    await page.locator('[data-new-issue]').first().waitFor()
    await expect.poll(() => hint.count()).toBe(0)
    await reloadPage(page)
    expect(await hint.count()).toBe(0)
    await page.keyboard.press('c')
    await page.keyboard.press('j')
    await page.keyboard.press('/')
    expect(await page.locator('[role="dialog"], input:focus').count()).toBe(0)
    await user.click()
    await page.getByRole('menuitem', { name: 'Account' }).click()
    expect(await toggle.getAttribute('aria-checked')).toBe('false')
    await toggle.click()
    await page.goBack()
    await page.locator('[data-new-issue]').first().waitFor()
    await expect.poll(() => hint.count()).toBe(1)
    await page.keyboard.press('c')
    await page.getByRole('dialog', { name: 'Create a card' }).waitFor()
  })

  test('inline creation keeps the chosen kind when focus moves to the title', { timeout: 60_000 }, async () => {
    const page = await openProject('backlog')
    await page.getByRole('button', { name: 'Add issue to Inbox' }).click()
    await chooseKind(page, 'Bug')
    await choosePriority(page, 'High')
    await page.getByRole('button', { name: 'Due date', exact: true }).click()
    await choosePastDate(page)
    const title = page.getByPlaceholder('What needs to be done?')
    await title.fill('Inline bug')
    await title.press('Enter')
    const inbox = page.locator('[data-backlog-section="inbox"]')
    await inbox.getByRole('img', { name: 'Bug' }).waitFor()
    await inbox.getByRole('img', { name: 'Priority: High' }).waitFor()
    await inbox.getByText(/Overdue · \w+ 15/).waitFor()
  })

  test('due dates persist on the board and can be cleared', { timeout: 60_000 }, async () => {
    const page = await openProject('board')
    await page.setViewportSize({ width: 1700, height: 900 })
    const link = page.locator(`[data-board-card="${prefix}-1"]`)
    await link.click()
    await page.getByRole('button', { name: 'Set due date' }).click()
    await choosePastDate(page)
    const late = link.getByText(/Overdue · \w+ 15/)
    await late.waitFor()
    await reloadPage(page)
    await late.waitFor()
    if (!await page.locator('[data-card-panel-docked]').isVisible()) await link.click()
    await page.getByRole('button', { name: /Due date: \w+ 15/ }).click()
    await page.getByRole('button', { name: 'Clear due date' }).click()
    await page.locator('[data-timeline-view="activity"]').click()
    await page.getByText(/from \w+ 15(, \d{4})? to None/).waitFor()
    expect(await late.count()).toBe(0)
  })

  test('issue priority persists on the board and clearing it records both values', { timeout: 60_000 }, async () => {
    const page = await openProject('board')
    await page.setViewportSize({ width: 1700, height: 900 })
    const link = page.locator(`[data-board-card="${prefix}-1"]`)
    await link.click()
    await page.getByRole('button', { name: 'Priority: None' }).waitFor()
    await choosePriority(page, 'Urgent')
    const icon = link.getByRole('img', { name: 'Priority: Urgent' })
    await icon.waitFor()
    await reloadPage(page)
    await icon.waitFor()
    if (!await page.locator('[data-card-panel-docked]').isVisible()) await link.click()
    await page.locator('[data-timeline-view="activity"]').click()
    await page.getByText(/from None to Urgent/).waitFor()
    await choosePriority(page, 'None')
    await page.getByText(/from Urgent to None/).waitFor()
    await link.waitFor()
    expect(await link.locator('[data-card-priority-icon]').count()).toBe(0)
  })

  test('an existing issue can change kind and records both values', { timeout: 60_000 }, async () => {
    const page = await openProject('board')
    await page.setViewportSize({ width: 1700, height: 900 })
    const link = page.locator(`[data-board-card="${prefix}-1"]`)
    await link.waitFor()
    expect(await link.locator('[data-card-kind-icon]').count()).toBe(0)
    await link.click()
    await chooseKind(page, 'Bug')
    await link.getByRole('img', { name: 'Bug' }).waitFor()
    await reloadPage(page)
    await link.getByRole('img', { name: 'Bug' }).waitFor()
    if (!await page.locator('[data-card-panel-docked]').isVisible()) await link.click()
    await page.locator('[data-timeline-view="activity"]').click()
    await page.getByText(/from Unspecified to Bug/).waitFor()
    await chooseKind(page, 'Unspecified')
    await page.getByText(/from Bug to Unspecified/).waitFor()
    await link.waitFor()
    expect(await link.locator('[data-card-kind-icon]').count()).toBe(0)
    const cleared = page.getByRole('button', { name: 'Kind: Unspecified' })
    await cleared.locator('[data-card-kind-icon]').waitFor()
  })

  test('closing a docked issue returns focus to the board card', async () => {
    const page = await openProject('board')
    await page.setViewportSize({ width: 1700, height: 900 })
    const link = page.locator(`[data-board-card="${prefix}-1"]`)
    await link.press('Enter')
    await page.locator('[data-card-panel-docked]').waitFor()
    await page.locator('[data-card-panel-docked] h1').press('Escape')
    await expect.poll(() => link.evaluate(el => el === document.activeElement)).toBe(true)
  })

  test('the button and C open the dialog, Escape closes it and returns focus', { timeout: 60_000 }, async () => {
    const page = await openProject('backlog')
    const button = page.getByRole('button', { name: /New issue/ })

    const hint = await button.locator('kbd').evaluate((element) => {
      const style = getComputedStyle(element)
      return { border: style.borderTopColor, transform: style.textTransform, text: element.textContent }
    })
    expect(hint).toEqual({ border: 'rgba(0, 0, 0, 0)', transform: 'none', text: 'C' })

    await button.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('dialog', { name: 'Create a card' }).waitFor()
    await page.keyboard.press('Escape')
    await expectClosed(page)
    await expect.poll(() => button.evaluate(element => element === document.activeElement)).toBe(true)

    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await page.keyboard.press('c')
    await page.getByRole('dialog', { name: 'Create a card' }).waitFor()
    await page.keyboard.press('Escape')
    await expectClosed(page)
  })

  test('C typed into an input does not open the dialog', { timeout: 60_000 }, async () => {
    const page = await openProject('backlog')
    await page.getByRole('button', { name: 'Add issue to Inbox' }).click()
    const input = page.getByPlaceholder('What needs to be done?')
    await input.waitFor()
    await input.pressSequentially('cc')
    const typed = () => page.evaluate(() => document.querySelector<HTMLInputElement>('[data-inline-create] input')?.value ?? null)
    await expect.poll(typed).toBe('cc')
    expect(await page.getByRole('dialog').count()).toBe(0)

    await page.getByRole('button', { name: /New issue/ }).click()
    const title = page.getByRole('dialog').getByRole('textbox', { name: 'Title' })
    await title.fill('')
    await title.pressSequentially('cc')
    await expect.poll(() => title.inputValue()).toBe('cc')
    expect(await page.getByRole('dialog').count()).toBe(1)
  })

  test('creating from the board makes an Inbox card and a toast linking to it', { timeout: 60_000 }, async () => {
    const page = await openProject('board')
    await page.getByRole('button', { name: /New issue/ }).click()
    await page.getByRole('dialog').getByRole('textbox', { name: 'Title' }).fill('From the board')
    await page.getByRole('button', { name: 'Create card' }).click()
    const link = page.getByRole('link', { name: 'View card' })
    await link.waitFor()
    expect(await link.getAttribute('href')).toBe(`/cards/${prefix}-2`)
    const [created] = await database.select().from(card)
      .where(and(eq(card.projectId, projectId!), eq(card.title, 'From the board')))
    expect(created?.backlogSection).toBe('inbox')
  })

  test('creating from the backlog shows the card in the Inbox without a reload', { timeout: 60_000 }, async () => {
    const page = await openProject('backlog')
    await page.evaluate(() => {
      (window as unknown as { __marker: boolean }).__marker = true
    })
    await page.keyboard.press('c')
    await page.getByRole('dialog').getByRole('textbox', { name: 'Title' }).fill('From the backlog')
    await chooseKind(page, 'Story')
    await choosePriority(page, 'Low')
    await page.getByRole('button', { name: 'Estimate', exact: true }).click()
    const points = page.getByRole('spinbutton', { name: 'Estimate in points', exact: true })
    await points.fill('7')
    await expect.poll(() => points.isEnabled()).toBe(true)
    await points.press('Enter')
    await points.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Create card' }).click()
    await expectClosed(page)
    await expect.poll(() => page.locator('[data-backlog-section="inbox"]').getByText('From the backlog').count()).toBe(1)
    await page.locator('[data-backlog-section="inbox"]').getByText('7 pts', { exact: true }).waitFor()
    await page.locator('[data-backlog-section="inbox"]').getByRole('img', { name: 'Story' }).waitFor()
    await page.locator('[data-backlog-section="inbox"]').getByRole('img', { name: 'Priority: Low' }).waitFor()
    expect(await page.evaluate(() => (window as unknown as { __marker?: boolean }).__marker)).toBe(true)
  })

  test('C on the epics page opens the New epic popover, not the issue dialog', { timeout: 60_000 }, async () => {
    const page = await openProject('epics')
    expect(await page.getByRole('button', { name: /New issue/ }).count()).toBe(0)
    await page.keyboard.press('c')
    await expect.poll(() => page.getByRole('textbox', { name: 'Epic title' }).count()).toBe(1)
    expect(await page.getByRole('dialog', { name: 'Create a card' }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await page.getByRole('textbox', { name: 'Epic title' }).waitFor({ state: 'detached' })
    await expect.poll(() => page.getByRole('button', { name: /New epic/ })
      .evaluate(element => element === document.activeElement)).toBe(true)
  })

  test('the button is reachable at 390px', { timeout: 60_000 }, async () => {
    const page = await openProject('backlog')
    await page.setViewportSize({ width: 390, height: 800 })
    const button = page.getByRole('button', { name: /New issue/ })
    await button.waitFor()
    const box = await button.boundingBox()
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true)
    await button.click()
    await page.getByRole('dialog', { name: 'Create a card' }).waitFor()
  })
})
