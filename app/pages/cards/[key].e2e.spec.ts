/// <reference types="node" />
import { env } from 'node:process'

import { createPage, waitForHydration } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import type { Locator } from 'playwright-core'
import { and, eq, or, sql } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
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

describe('card details', async () => {
  await setupE2e()

  test('shows and edits an owned card with safe Markdown', { timeout: 60_000 }, async () => {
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

    const [createdProject] = await database
      .insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning({ id: project.id })

    if (!createdProject) {
      throw new Error('Project was not returned after creation')
    }

    projectId = createdProject.id
    await database.insert(card).values({
      projectId,
      number: 1,
      rank: 1,
      title: 'Show card details',
      description: '# Acceptance criteria\n\n[Outside](https://example.com)\n\n<script>alert("unsafe")</script>',
      backlogSection: 'ready',
      status: 'in_progress'
    })

    await page.goto(new URL('/cards/CF-1', page.url()).href)

    await expect.poll(
      () => page.getByRole('heading', { name: 'Show card details', level: 1 }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('heading', { name: 'Acceptance criteria', level: 2 }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Backlog' }).getAttribute('href')
    ).toBe(`/projects/${projectId}/backlog`)
    const sidebarBacklog = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Backlog' })
    await expect.poll(() => sidebarBacklog.count()).toBe(1)
    await expect.poll(() => sidebarBacklog.getAttribute('href')).toBe(`/projects/${projectId}/backlog`)
    const details = page.locator('[data-card-fields]')
    await expect.poll(() => details.isVisible()).toBe(true)
    await expect.poll(() => page.getByText('In progress', { exact: true }).isVisible()).toBe(true)
    await expect.poll(
      () => details.getByRole('button', { name: 'Change the backlog section of CF-1' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Confetti' }).getAttribute('href')
    ).toBe(`/projects/${projectId}/backlog`)

    const outsideLink = page.getByRole('link', { name: 'Outside' })
    await expect.poll(() => outsideLink.getAttribute('target')).toBe('_blank')
    await expect.poll(() => outsideLink.getAttribute('rel')).toBe('noopener noreferrer')
    expect(await page.locator('article script').count()).toBe(0)
    await expect.poll(() => page.getByText('<script>alert("unsafe")</script>').isVisible())
      .toBe(true)

    await page.getByRole('heading', { name: 'Show card details', level: 1 }).click()
    await page.getByRole('textbox').fill('Updated card details')
    await page.getByRole('button', { name: 'Confirm title' }).click()
    await expect.poll(
      () => page.getByRole('heading', { name: 'Updated card details', level: 1 }).isVisible()
    ).toBe(true)

    await page.getByRole('heading', { name: 'Acceptance criteria', level: 2 }).click()
    await page.locator('[contenteditable="true"]').fill('Updated description')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => page.getByText('Updated description', { exact: true }).isVisible()).toBe(true)

    await details.getByRole('button', { name: 'Change the backlog section of CF-1' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Inbox' }).click()
    await expect.poll(() => details.getByText('Inbox', { exact: true }).isVisible()).toBe(true)
    await page.getByRole('button', { name: 'Change the status of CF-1' }).click()
    await page.getByText('Done', { exact: true }).last().click()
    await expect.poll(() => page.getByText('Done', { exact: true }).isVisible()).toBe(true)
    expect(await details.getByRole('button', { name: 'Change the backlog section of CF-1' }).count()).toBe(0)

    const malformedStatus = await page.evaluate(async () => {
      return (await fetch('/api/v1/cards/not-a-card-key')).status
    })
    expect(malformedStatus).toBe(404)
  })

  async function seed(options: { prefix?: string } = {}) {
    const page = await createPage('/login')
    const account = await createTestAccount({ name: 'Project Owner' })
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select({ id: user.id }).from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database
      .insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: options.prefix ?? 'CF' })
      .returning({ id: project.id })
    if (!createdProject) throw new Error('Project was not returned after creation')
    projectId = createdProject.id
    return { page, projectId: createdProject.id }
  }

  const box = async (locator: Locator) => (await locator.boundingBox())!

  test('lays the page out in two columns on desktop and stacks it on mobile', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    const [issue] = await database.insert(card).values({
      projectId: id, number: 1, rank: 1, title: 'Lay out the card page', description: 'Body text', backlogSection: 'ready', status: 'in_progress'
    }).returning({ id: card.id })
    await database.insert(card).values({ projectId: id, number: 2, rank: 2, title: 'First task', type: 'task', parentCardId: issue!.id })

    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(new URL('/cards/CF-1', page.url()).href)
    const fields = page.locator('[data-card-fields]')
    const title = page.getByRole('heading', { name: 'Lay out the card page', level: 1 })
    const description = page.locator('[data-card-description]')
    await fields.waitFor()
    const desktop = { fields: await box(fields), title: await box(title), description: await box(description) }
    // Sidebar on the right, 280px wide, level with the title; the content column to its left.
    expect(desktop.fields.width).toBe(280)
    expect(desktop.fields.x).toBeGreaterThan(desktop.description.x + desktop.description.width)
    expect(desktop.fields.y).toBeLessThan(desktop.title.y)
    // The description starts beside the sidebar, not below it.
    expect(desktop.description.y).toBeLessThan(desktop.fields.y + desktop.fields.height)
    expect(await title.evaluate(el => getComputedStyle(el).fontSize)).toBe('28px')
    expect(await fields.evaluate(el => getComputedStyle(el).borderTopWidth)).toBe('1px')

    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(async () => (await box(fields)).width).toBeGreaterThan(300)
    const mobile = { fields: await box(fields), title: await box(title), description: await box(description) }
    // Stacked: title, then the fields, then the description, all in one column.
    expect(mobile.fields.y).toBeGreaterThan(mobile.title.y + mobile.title.height)
    expect(mobile.description.y).toBeGreaterThan(mobile.fields.y + mobile.fields.height)
    expect(mobile.fields.x).toBe(mobile.description.x)
    expect(await title.evaluate(el => getComputedStyle(el).fontSize)).toBe('22px')
    expect(await fields.evaluate(el => getComputedStyle(el).borderTopWidth)).toBe('0px')
  })

  test('shows the metadata fields of an issue and of an epic', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    await database.insert(card).values([
      { projectId: id, number: 1, rank: 1, title: 'An issue', backlogSection: 'refined' },
      { projectId: id, number: 2, rank: 2, title: 'An epic', type: 'epic' }
    ])
    const labels = () => page.locator('[data-card-fields] dt').allInnerTexts()

    await page.goto(new URL('/cards/CF-1', page.url()).href)
    await page.locator('[data-card-fields]').waitFor()
    expect((await labels()).map(label => label.trim())).toEqual(['Status', 'Backlog section', 'Epic', 'Created', 'Updated'])
    await expect.poll(() => page.locator('[data-card-type]').textContent()).toBe('Issue')
    await expect.poll(() => page.locator('[data-card-fields] time').count()).toBe(2)
    expect(await page.locator('select').count()).toBe(0)
    await page.getByRole('button', { name: 'Change epic' }).click()
    await expect.poll(() => page.getByRole('menuitemcheckbox', { name: 'No epic' }).isVisible()).toBe(true)
    await page.keyboard.press('Escape')

    await page.goto(new URL('/cards/CF-2', page.url()).href)
    await expect.poll(() => page.locator('[data-card-type]').textContent()).toBe('Epic')
    expect((await labels()).map(label => label.trim())).toEqual(['Status', 'Created', 'Updated'])
  })

  test('uses the designed tasks list and description box on the page', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    const [issue] = await database.insert(card).values({
      projectId: id, number: 1, rank: 1, title: 'Plan the work', backlogSection: 'ready'
    }).returning({ id: card.id })
    await database.insert(card).values([
      { projectId: id, number: 2, rank: 2, title: 'Done task', type: 'task', parentCardId: issue!.id, status: 'done' },
      { projectId: id, number: 3, rank: 3, title: 'Open task', type: 'task', parentCardId: issue!.id }
    ])

    await page.goto(new URL('/cards/CF-1', page.url()).href)
    const tasks = page.locator('[data-card-tasks]')
    await tasks.waitFor()
    await expect.poll(() => tasks.getByRole('heading', { name: 'Tasks', level: 2 }).isVisible()).toBe(true)
    expect(await page.getByRole('heading', { name: 'Subtasks' }).count()).toBe(0)
    await expect.poll(() => tasks.getByText('1 of 2', { exact: true }).isVisible()).toBe(true)
    await expect.poll(() => tasks.getByRole('img', { name: '1 of 2 tasks done' }).isVisible()).toBe(true)
    const rows = tasks.locator('ol > li')
    expect(await rows.count()).toBe(2)
    expect((await box(rows.first())).height).toBe(38)
    expect(await tasks.locator('[data-task-status="done"]').count()).toBe(1)
    expect(await tasks.locator('ol').evaluate(el => getComputedStyle(el).borderTopLeftRadius)).toBe('12px')

    await tasks.getByRole('button', { name: 'Add subtask' }).click()
    await tasks.getByPlaceholder('Add a task').fill('Brand new task')
    await tasks.getByPlaceholder('Add a task').press('Enter')
    await expect.poll(() => tasks.getByText('Brand new task', { exact: true }).isVisible()).toBe(true)
    await expect.poll(() => tasks.getByText('1 of 3', { exact: true }).isVisible()).toBe(true)

    // Empty description: the dashed box opens the editor.
    const empty = page.locator('[data-description-empty]')
    expect(await empty.evaluate(el => getComputedStyle(el).borderTopStyle)).toBe('dashed')
    expect(await page.locator('[contenteditable="true"]').count()).toBe(0)
    await empty.click()
    await expect.poll(() => page.locator('[contenteditable="true"]').count()).toBe(1)
    await page.locator('[contenteditable="true"]').fill('Written from the box')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => page.getByText('Written from the box', { exact: true }).isVisible()).toBe(true)
    expect(await page.locator('[data-description-empty]').count()).toBe(0)

    // The Edit button next to the heading opens the same editor.
    await expect.poll(() => page.getByRole('button', { name: 'Edit', exact: true }).count()).toBe(1)
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect.poll(() => page.locator('[contenteditable="true"]').isVisible()).toBe(true)
    expect(await page.getByRole('button', { name: 'Edit', exact: true }).count()).toBe(0)
  })

  test('presents a completed card and lets it be reopened', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    const [issue] = await database.insert(card).values({
      projectId: id, number: 1, rank: 1, title: 'Ship it', backlogSection: 'ready', status: 'done'
    }).returning({ id: card.id })
    await database.insert(card).values([
      { projectId: id, number: 2, rank: 2, title: 'One', type: 'task', parentCardId: issue!.id, status: 'done' },
      { projectId: id, number: 3, rank: 3, title: 'Two', type: 'task', parentCardId: issue!.id, status: 'done' },
      { projectId: id, number: 4, rank: 4, title: 'Open card', status: 'in_progress' }
    ])

    await page.goto(new URL('/cards/CF-1', page.url()).href)
    const banner = page.locator('[data-card-completed]')
    await expect.poll(() => banner.textContent().then(text => text?.replace(/\s+/g, ' ').trim()))
      .toBe('Completed · all 2 tasks done. Nice one.')
    expect(await banner.getAttribute('role')).toBe('status')
    // Done cards have no section menu, and the pill carries the done colour.
    expect(await page.locator('[data-card-fields]').getByRole('button', { name: /backlog section/ }).count()).toBe(0)
    await expect.poll(() => page.locator('[data-status-pill="done"]').isVisible()).toBe(true)

    await page.getByRole('button', { name: 'Reopen' }).click()
    await expect.poll(() => page.locator('[data-status-pill="todo"]').isVisible()).toBe(true)
    await expect.poll(() => banner.count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Reopen' }).count()).toBe(0)
    // The pill updates optimistically, so wait for the PATCH to reach the database.
    await expect.poll(async () => {
      const [reopened] = await database.select({ status: card.status }).from(card).where(eq(card.id, issue!.id))
      return reopened?.status
    }).toBe('todo')

    // A card that was never done shows neither the banner nor Reopen.
    await page.goto(new URL('/cards/CF-4', page.url()).href)
    await page.locator('[data-card-fields]').waitFor()
    expect(await page.locator('[data-card-completed]').count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Reopen' }).count()).toBe(0)
  })

  async function seedEpic() {
    const { page, projectId: id } = await seed()
    const [epic, other] = await database.insert(card).values([
      { projectId: id, number: 1, rank: 1, title: 'Board workflow', type: 'epic' },
      { projectId: id, number: 2, rank: 2, title: 'Other epic', type: 'epic' }
    ]).returning({ id: card.id })
    await database.insert(card).values([
      { projectId: id, number: 3, rank: 3, title: 'Query the board', status: 'done', epicId: epic!.id },
      { projectId: id, number: 4, rank: 4, title: 'Render the columns', epicId: epic!.id },
      { projectId: id, number: 5, rank: 5, title: 'Loose issue' },
      { projectId: id, number: 6, rank: 6, title: 'Needle in another epic', epicId: other!.id }
    ])
    await page.goto(new URL('/cards/CF-1', page.url()).href)
    const issues = page.locator('[data-card-epic-issues]')
    await issues.waitFor()
    await waitForHydration(page, page.url(), 'hydration')
    return { page, id, issues, menu: page.locator('[data-epic-issue-menu]'), epicId: epic!.id, otherId: other!.id }
  }

  // Scope by project: the test database keeps every earlier run's projects, each with its own card 5.
  const epicOf = async (projectId: string, key: number) => (await database.select({ epicId: card.epicId, backlogSection: card.backlogSection })
    .from(card).where(and(eq(card.projectId, projectId), eq(card.number, key))).then(rows => rows.find(Boolean)))!

  test('lists the issues of an epic like the tasks list', { timeout: 60_000 }, async () => {
    const { page, issues } = await seedEpic()
    await expect.poll(() => issues.getByRole('heading', { name: 'Issues', level: 2 }).isVisible()).toBe(true)
    expect(await issues.getByRole('heading', { name: 'Issues' }).evaluate(el => getComputedStyle(el).textTransform)).toBe('uppercase')
    await expect.poll(() => issues.getByText('1 of 2', { exact: true }).isVisible()).toBe(true)
    await expect.poll(() => issues.getByRole('img', { name: '1 of 2 issues done' }).isVisible()).toBe(true)
    const rows = issues.locator('ol > li')
    expect(await rows.count()).toBe(2)
    expect((await box(rows.first())).height).toBe(38)
    expect(await issues.locator('ol').evaluate(el => getComputedStyle(el.parentElement!).borderTopLeftRadius)).toBe('12px')

    const done = issues.getByRole('link', { name: 'CF-3 Query the board, Done' })
    const open = issues.getByRole('link', { name: 'CF-4 Render the columns, To do' })
    // Link name is the key, the title and the status as hidden text.
    expect(await done.count()).toBe(1)
    expect(await open.count()).toBe(1)
    expect(await done.getAttribute('href')).toBe('/cards/CF-3')
    expect(await done.locator('svg[data-status-icon="done"]').getAttribute('aria-hidden')).toBe('true')
    const colour = (locator: Locator) => locator.evaluate(el => getComputedStyle(el).color)
    const primary = await colour(open.locator('[data-key-prefix]'))
    expect(await colour(open.locator('span.flex-1'))).not.toBe(primary)
    expect(await colour(done.locator('span.flex-1'))).not.toBe(await colour(open.locator('span.flex-1')))

    await open.click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/cards/CF-4')
  })

  test('explains an empty epic and offers the add control', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    await database.insert(card).values({ projectId: id, number: 1, rank: 1, title: 'Empty epic', type: 'epic' })
    await page.goto(new URL('/cards/CF-1', page.url()).href)
    const issues = page.locator('[data-card-epic-issues]')
    await expect.poll(() => issues.getByText('No issues are linked to this epic yet. Use + to add one or create a new one.').isVisible()).toBe(true)
    expect(await issues.locator('ol').count()).toBe(0)
    expect(await issues.getByRole('button', { name: 'Add issue to CF-1' }).isVisible()).toBe(true)
  })

  test('links an existing issue from another epic through the add field', { timeout: 60_000 }, async () => {
    const { page, id, issues, menu, epicId } = await seedEpic()
    await issues.getByRole('button', { name: 'Add issue to CF-1' }).click()
    const field = menu.getByRole('combobox')
    await expect.poll(() => field.evaluate(el => el === document.activeElement)).toBe(true)
    await expect.poll(() => menu.getByRole('option', { name: /Loose issue/ }).isVisible()).toBe(true)
    // Already linked issues are not offered.
    expect(await menu.getByRole('option', { name: /Render the columns/ }).count()).toBe(0)
    await field.fill('needle')
    const option = menu.getByRole('option', { name: /Needle in another epic/ })
    await expect.poll(() => option.textContent()).toContain('Other epic')
    expect(await menu.getByRole('option', { name: /Loose issue/ }).count()).toBe(0)
    await option.click()
    await expect.poll(() => issues.getByRole('link', { name: 'CF-6 Needle in another epic, To do' }).isVisible()).toBe(true)
    await expect.poll(() => issues.getByText('1 of 3', { exact: true }).isVisible()).toBe(true)
    // The field clears and stays open for the next one.
    expect(await field.inputValue()).toBe('')
    expect(await field.evaluate(el => el === document.activeElement)).toBe(true)
    expect((await epicOf(id, 6)).epicId).toBe(epicId)

    await page.reload()
    await expect.poll(() => issues.getByRole('link', { name: 'CF-6 Needle in another epic, To do' }).isVisible()).toBe(true)
  })

  test('creates a new issue in the inbox, linked to the epic, from the same field', { timeout: 60_000 }, async () => {
    const { page, id, issues, menu, epicId } = await seedEpic()
    await issues.getByRole('button', { name: 'Add issue to CF-1' }).click()
    const field = menu.getByRole('combobox')
    expect(await menu.getByRole('option', { name: /^Create issue/ }).count()).toBe(0)
    await field.fill('Brand new issue')
    await expect.poll(() => menu.getByRole('option', { name: 'Create issue “Brand new issue”' }).isVisible()).toBe(true)
    await menu.getByRole('option', { name: 'Create issue “Brand new issue”' }).click()
    await expect.poll(() => issues.getByRole('link', { name: 'CF-7 Brand new issue, To do' }).isVisible()).toBe(true)
    await expect.poll(() => issues.getByText('1 of 3', { exact: true }).isVisible()).toBe(true)
    expect(await field.inputValue()).toBe('')
    const created = await database.select({ epicId: card.epicId, backlogSection: card.backlogSection, type: card.type })
      .from(card).where(and(eq(card.projectId, id), eq(card.number, 7)))
    expect(created).toEqual([{ epicId, backlogSection: 'inbox', type: 'issue' }])

    await page.reload()
    await expect.poll(() => issues.getByRole('link', { name: 'CF-7 Brand new issue, To do' }).isVisible()).toBe(true)
  })

  test('removes an issue from the epic with the keyboard, keeping its status, section and rank', { timeout: 60_000 }, async () => {
    const { page, id, issues, epicId } = await seedEpic()
    // Non-default status and section so a removal that resets them is noticed.
    await database.update(card).set({ status: 'in_progress', backlogSection: 'ready' })
      .where(and(eq(card.projectId, id), eq(card.number, 4)))
    await page.reload()
    await waitForHydration(page, page.url(), 'hydration')
    const [before] = await database.select({ status: card.status, backlogSection: card.backlogSection, rank: card.rank })
      .from(card).where(and(eq(card.projectId, id), eq(card.number, 4)))
    expect(before).toMatchObject({ status: 'in_progress', backlogSection: 'ready' })
    const remove = issues.getByRole('button', { name: 'Remove CF-4 from the epic' })
    await expect.poll(() => remove.count()).toBe(1)
    await remove.focus()
    await page.keyboard.press('Enter')

    await expect.poll(() => issues.getByRole('link', { name: /CF-4/ }).count()).toBe(0)
    await expect.poll(() => issues.getByText('1 of 1', { exact: true }).isVisible()).toBe(true)
    await expect.poll(() => issues.getByRole('img', { name: '1 of 1 issues done' }).isVisible()).toBe(true)
    // The list updates optimistically; the PATCH lands after it.
    await expect.poll(async () => (await epicOf(id, 4)).epicId).toBeNull()
    const [after] = await database.select({ status: card.status, backlogSection: card.backlogSection, rank: card.rank })
      .from(card).where(and(eq(card.projectId, id), eq(card.number, 4)))
    expect(after).toEqual(before)
    await expect.poll(async () => {
      const events = await database.select({ payload: domainEvent.payload }).from(domainEvent)
        .where(and(eq(domainEvent.projectId, id), eq(domainEvent.type, 'card.updated')))
      return events.map(event => event.payload)
    }).toContainEqual({ key: 'CF-4', previous: { epicKey: 'CF-1' }, changes: { epicKey: null } })
    // The other row stays linked.
    expect((await epicOf(id, 3)).epicId).toBe(epicId)
  })

  test('picks with the keyboard and closes with Escape back on the add button', { timeout: 60_000 }, async () => {
    const { page, id, issues, menu, epicId } = await seedEpic()
    const add = issues.getByRole('button', { name: 'Add issue to CF-1' })
    await add.click()
    const field = menu.getByRole('combobox')
    await expect.poll(() => menu.getByRole('option').count()).toBe(2)
    // Candidates are CF-5 and CF-6 in order; nothing is highlighted until an arrow key.
    expect(await field.getAttribute('aria-activedescendant')).toBeNull()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => menu.getByRole('option', { selected: true }).allTextContents()).toEqual([expect.stringContaining('CF-6')])
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => menu.getByRole('option', { selected: true }).allTextContents()).toEqual([expect.stringContaining('CF-5')])
    await page.keyboard.press('Enter')
    await expect.poll(() => issues.getByRole('link', { name: 'CF-5 Loose issue, To do' }).isVisible()).toBe(true)
    // The link shows optimistically; the PATCH lands after it.
    await expect.poll(async () => (await epicOf(id, 5)).epicId).toBe(epicId)

    await page.keyboard.press('Escape')
    await expect.poll(() => menu.count()).toBe(0)
    await expect.poll(() => add.evaluate(el => el === document.activeElement)).toBe(true)

    // Clicking outside closes it too, and focus is back on the add button.
    await add.click()
    await expect.poll(() => menu.getByRole('combobox').isVisible()).toBe(true)
    await page.locator('[data-card-fields]').click({ position: { x: 4, y: 4 } })
    await expect.poll(() => menu.count()).toBe(0)
    await expect.poll(() => add.evaluate(el => el === document.activeElement)).toBe(true)
  })

  test('opens the add field as a dropdown anchored to the add button', { timeout: 60_000 }, async () => {
    const { page, issues, menu } = await seedEpic()
    const add = issues.getByRole('button', { name: 'Add issue to CF-1' })
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await add.click()
      await menu.getByRole('combobox').waitFor()
      // It floats in an overlay outside the section, below the button and aligned to its right edge.
      expect(await issues.locator('[data-epic-issue-menu]').count()).toBe(0)
      await expect.poll(async () => (await box(menu)).width).toBeGreaterThan(280)
      const [button, panel] = [await box(add), await box(menu)]
      expect(panel.width).toBeLessThanOrEqual(320)
      expect(panel.y).toBeGreaterThanOrEqual(button.y + button.height)
      expect(panel.y).toBeLessThan(button.y + button.height + 24)
      expect(panel.x).toBeGreaterThanOrEqual(0)
      expect(panel.x + panel.width).toBeLessThanOrEqual(width)
      if (width > 400) expect(Math.abs(panel.x + panel.width - (button.x + button.width))).toBeLessThan(12)
      await page.keyboard.press('Escape')
      await expect.poll(() => menu.count()).toBe(0)
    }
  })
  test('styles the dropdown as a quiet bordered panel with a marked active option', { timeout: 60_000 }, async () => {
    const { page, issues, menu } = await seedEpic()
    // Resolve design tokens to the rgb() the browser computes.
    const token = (name: string, property = 'color') => page.evaluate(([n, prop]) => {
      const probe = document.createElement('div')
      probe.style.setProperty(prop!, `var(${n})`)
      document.body.append(probe)
      const value = getComputedStyle(probe).getPropertyValue(prop!)
      probe.remove()
      return value
    }, [name, property])
    const border = await token('--ui-border')
    const ring = await token('--cf-ring')
    const primary = await token('--ui-primary')
    const tint = await token('--cf-tint', 'background-color')
    expect(ring).not.toBe(border)

    await issues.getByRole('button', { name: 'Add issue to CF-1' }).click()
    const field = menu.getByRole('combobox')
    await expect.poll(() => field.evaluate(el => el === document.activeElement)).toBe(true)
    // The borderless search row draws no focus outline of its own.
    expect(await field.evaluate(el => getComputedStyle(el).outlineStyle)).toBe('none')
    // The container keeps its hairline border colour while the input inside has focus.
    const panel = menu.locator('xpath=..')
    const shadow = await panel.evaluate(el => getComputedStyle(el).boxShadow)
    expect(shadow).toContain(border)
    expect(shadow).not.toContain(ring)
    expect(await panel.evaluate(el => getComputedStyle(el).borderTopLeftRadius)).toBe('10px')

    const loose = menu.getByRole('option', { name: /Loose issue/ })
    const needle = menu.getByRole('option', { name: /Needle in another epic/ })
    await expect.poll(() => needle.count()).toBe(1)
    // Nothing is active before an arrow key, so no row carries the Enter hint.
    expect(await menu.locator('[data-enter-hint]').count()).toBe(0)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => needle.getAttribute('aria-selected')).toBe('true')
    const style = () => needle.evaluate(el => ({ bg: getComputedStyle(el).backgroundColor, shadow: getComputedStyle(el).boxShadow }))
    // Resolve the primary token at assertion time: the colour mode can still settle after hydration in a full-suite run.
    await expect.poll(async () => (await style()).shadow.includes(await token('--ui-primary'))).toBe(true)
    const active = await style()
    expect(active.bg).toBe(tint)
    expect(active.shadow).toContain('inset')
    expect(await needle.locator('span.truncate').evaluate(el => getComputedStyle(el).fontWeight)).toBe('500')
    expect(await needle.locator('[data-enter-hint]').count()).toBe(1)
    expect(await menu.locator('[data-enter-hint]').count()).toBe(1)
    expect(await needle.locator('[data-enter-hint]').getAttribute('aria-hidden')).toBe('true')
    expect(await needle.textContent()).not.toContain('Other epic')

    await page.keyboard.press('ArrowUp')
    await expect.poll(() => loose.getAttribute('aria-selected')).toBe('true')
    expect(await loose.locator('[data-enter-hint]').count()).toBe(1)
    expect(await needle.locator('[data-enter-hint]').count()).toBe(0)
    expect(await needle.textContent()).toContain('Other epic')
    expect((await style()).bg).not.toBe(tint)
    expect((await style()).shadow).not.toContain(primary)

    // A normal focused input elsewhere still shows the design ring.
    await page.keyboard.press('Escape')
    // Closing the popover hands focus back to its trigger; wait for that before focusing the title, or it steals focus back.
    await expect.poll(() => menu.isVisible()).toBe(false)
    await page.getByRole('heading', { name: 'Board workflow', level: 1 }).click()
    const title = page.getByRole('textbox').first()
    await title.waitFor()
    await expect.poll(() => title.evaluate(el => el === document.activeElement)).toBe(true)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => title.evaluate(el => getComputedStyle(el).boxShadow)).toContain(ring)
  })
})
