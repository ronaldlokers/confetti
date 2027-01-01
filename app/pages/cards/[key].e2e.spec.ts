import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { cardCategory } from '~~/server/services/cards/card-status'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { box, seedCardPage } from '~~/test/helpers/card-page'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage, reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

let projectId: string | undefined
let userId: string | undefined
let email: string | undefined

const track = (rows: CreatedRows) => {
  projectId = rows.projectId
  userId = rows.userId
  email = rows.email
}

registerCleanup(() => {
  const rows = { projectId, userId, email }
  projectId = undefined
  userId = undefined
  email = undefined
  return rows
})

describe('card details', async () => {
  await setupE2e()

  const seed = (options: { prefix?: string } = {}) => seedCardPage(track, { prefix, ...options })

  test('small controls take a 44px tap on phones, and only on phones', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    await database.insert(card).values({ projectId: id, number: 1, rank: 1, title: 'Small controls', backlogSection: 'ready' })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    // Whether a touch 21px above and below the control's centre still lands on it.
    const reaches = (selector: string) => page.locator(selector).first().evaluate((el) => {
      el.scrollIntoView({ block: 'center' })
      const { x, y, width, height } = el.getBoundingClientRect()
      return [-21, 21].every(dy => el.contains(document.elementFromPoint(x + width / 2, y + height / 2 + dy)))
    })
    const controls = ['[data-account-menu]', '[data-timeline-view]', '[aria-label="Add subtask"]']
    await page.setViewportSize({ width: 390, height: 800 })
    for (const control of controls) await expect.poll(() => reaches(control), { message: control }).toBe(true)
    await page.setViewportSize({ width: 1280, height: 800 })
    for (const control of controls) await expect.poll(() => reaches(control), { message: control }).toBe(false)
  })

  test('shows and edits an owned card with safe Markdown', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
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
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning({ id: project.id })
    await syncProjectOwners(database)

    if (!createdProject) {
      throw new Error('Project was not returned after creation')
    }

    await createDefaultSections(database, createdProject.id)

    projectId = createdProject.id
    const [createdCard] = await database.insert(card).values({
      projectId,
      number: 1,
      rank: 1,
      title: 'Show card details',
      description: '# Acceptance criteria\n\n[Outside](https://example.com)\n\n<script>alert("unsafe")</script>',
      backlogSection: 'ready',
      statusId: await statusIdOf(database, projectId, 'in_progress')
    }).returning({ id: card.id })
    await database.insert(domainEvent).values({
      type: 'card.created',
      version: 1,
      actorId: owner.id,
      projectId,
      aggregateType: 'card',
      aggregateId: createdCard!.id,
      payload: { key: `${prefix}-1`, title: 'Show card details' }
    })

    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    await expect.poll(() => page.getByText('by Project Owner').isVisible()).toBe(true)

    await expect.poll(
      () => page.getByRole('heading', { name: 'Show card details', level: 1 }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('heading', { name: 'Acceptance criteria', level: 2 }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Backlog' }).getAttribute('href')
    ).toBe(`/projects/${projectId}/backlog`)
    const planLink = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Plan' })
    await expect.poll(() => planLink.count()).toBe(1)
    await expect.poll(() => planLink.getAttribute('href')).toBe(`/projects/${projectId}/backlog`)
    const details = page.locator('[data-card-fields]')
    await expect.poll(() => details.isVisible()).toBe(true)
    await expect.poll(() => page.getByText('In Progress', { exact: true }).isVisible()).toBe(true)
    await expect.poll(
      () => details.getByRole('button', { name: `Change the backlog section of ${prefix}-1` }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Confetti' }).getAttribute('href')
    ).toBe(`/projects/${projectId}`)

    const outsideLink = page.getByRole('link', { name: 'Outside' })
    await expect.poll(() => outsideLink.getAttribute('target')).toBe('_blank')
    await expect.poll(() => outsideLink.getAttribute('rel')).toBe('noopener noreferrer')
    expect(await page.locator('article script').count()).toBe(0)
    await expect.poll(() => page.getByText('<script>alert("unsafe")</script>').isVisible())
      .toBe(true)

    await page.getByRole('heading', { name: 'Show card details', level: 1 }).click()
    await page.locator('[data-card-detail] header').getByRole('textbox').fill('Updated card details')
    await page.getByRole('button', { name: 'Confirm title' }).click()
    await expect.poll(
      () => page.getByRole('heading', { name: 'Updated card details', level: 1 }).evaluate(el => el === document.activeElement)
    ).toBe(true)

    await page.getByRole('heading', { name: 'Acceptance criteria', level: 2 }).click()
    await page.locator('[aria-labelledby="card-description-heading"] [contenteditable="true"]').fill('Updated description')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => page.getByText('Updated description', { exact: true }).isVisible()).toBe(true)

    await expect.poll(() => page.locator('[data-description-edit]:focus').count()).toBe(1)
    await details.getByRole('button', { name: `Change the backlog section of ${prefix}-1` }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Inbox' }).click()
    await expect.poll(() => details.getByText('Inbox', { exact: true }).isVisible()).toBe(true)
    await page.getByRole('button', { name: `Change the status of ${prefix}-1` }).click()
    await page.getByText('Done', { exact: true }).last().click()
    // By the button's name: the activity timeline shows a "Done" pill of its own once it has loaded.
    await expect.poll(() => page.getByRole('button', { name: `Done: change the status of ${prefix}-1` }).isVisible()).toBe(true)
    expect(await details.getByRole('button', { name: `Change the backlog section of ${prefix}-1` }).count()).toBe(0)

    const malformedStatus = await page.evaluate(async () => {
      return (await fetch('/api/v1/cards/not-a-card-key')).status
    })
    expect(malformedStatus).toBe(404)
  })
  test('lays the page out in two columns on desktop and stacks it on mobile', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    const [issue] = await database.insert(card).values({
      projectId: id, number: 1, rank: 1, title: 'Lay out the card page', description: 'Body text', backlogSection: 'ready', statusId: await statusIdOf(database, id, 'in_progress')
    }).returning({ id: card.id })
    await database.insert(card).values({ projectId: id, number: 2, rank: 2, title: 'First task', type: 'task', parentCardId: issue!.id })

    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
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
    // The other properties wait behind "Details": status and assignees stay, the description comes up.
    const more = page.locator('[data-card-more-fields]')
    const toggle = page.getByRole('button', { name: /^Details/ })
    expect(await more.isVisible()).toBe(false)
    expect(await page.locator('[data-status-button]').isVisible()).toBe(true)
    await toggle.click()
    expect(await more.isVisible()).toBe(true)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await toggle.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 390, height: 844 })
    await toggle.click()
    expect(await more.isVisible()).toBe(false)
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

    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    await page.locator('[data-card-fields]').waitFor()
    expect((await labels()).map(label => label.trim())).toEqual(['Status', 'Assignees', 'Type', 'Priority', 'Due date', 'Estimate', 'Backlog section', 'Epic', 'Labels', 'Created', 'Updated'])
    await expect.poll(() => page.locator('[data-card-type]').textContent()).toBe('Issue')
    await expect.poll(() => page.locator('[data-card-fields] time').count()).toBe(2)
    expect(await page.locator('select').count()).toBe(0)
    await page.getByRole('button', { name: 'Change epic' }).click()
    await expect.poll(() => page.getByRole('menuitemcheckbox', { name: 'No epic' }).isVisible()).toBe(true)
    await page.keyboard.press('Escape')

    await page.goto(new URL(`/cards/${prefix}-2`, page.url()).href, { waitUntil: 'hydration' })
    await expect.poll(() => page.locator('[data-card-type]').textContent()).toBe('Epic')
    expect((await labels()).map(label => label.trim())).toEqual(['Status', 'Assignees', 'Type', 'Due date', 'Labels', 'Created', 'Updated'])
  })

  test('uses the designed tasks list and description box on the page', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    const [issue] = await database.insert(card).values({
      projectId: id, number: 1, rank: 1, title: 'Plan the work', backlogSection: 'ready'
    }).returning({ id: card.id })
    await database.insert(card).values([
      { projectId: id, number: 2, rank: 2, title: 'Done task', type: 'task', parentCardId: issue!.id, statusId: await statusIdOf(database, id, 'done') },
      { projectId: id, number: 3, rank: 3, title: 'Open task', type: 'task', parentCardId: issue!.id }
    ])

    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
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
    await tasks.getByRole('button', { name: 'Priority' }).click()
    const medium = page.getByRole('menuitemradio', { name: 'Medium' })
    await medium.click()
    await medium.waitFor({ state: 'detached' })
    await tasks.getByPlaceholder('Add a task').fill('Brand new task')
    await tasks.getByPlaceholder('Add a task').press('Enter')
    await expect.poll(() => tasks.getByText('Brand new task', { exact: true }).isVisible()).toBe(true)
    await tasks.getByRole('img', { name: 'Priority: Medium' }).waitFor()
    await expect.poll(() => tasks.getByText('1 of 3', { exact: true }).isVisible()).toBe(true)

    // Empty description: the dashed box opens the editor.
    const empty = page.locator('[data-description-empty]')
    expect(await empty.evaluate(el => getComputedStyle(el).borderTopStyle)).toBe('dashed')
    expect(await page.locator('[aria-labelledby="card-description-heading"] [contenteditable="true"]').count()).toBe(0)
    await empty.click()
    await expect.poll(() => page.locator('[aria-labelledby="card-description-heading"] [contenteditable="true"]').count()).toBe(1)
    await page.locator('[aria-labelledby="card-description-heading"] [contenteditable="true"]').fill('Written from the box')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => page.getByText('Written from the box', { exact: true }).isVisible()).toBe(true)
    expect(await page.locator('[data-description-empty]').count()).toBe(0)

    // The Edit button next to the heading opens the same editor.
    await expect.poll(() => page.getByRole('button', { name: 'Edit', exact: true }).count()).toBe(1)
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect.poll(() => page.locator('[aria-labelledby="card-description-heading"] [contenteditable="true"]').isVisible()).toBe(true)
    expect(await page.getByRole('button', { name: 'Edit', exact: true }).count()).toBe(0)
  })

  test('presents a completed card and lets it be reopened', { timeout: 60_000 }, async () => {
    const { page, projectId: id } = await seed()
    const [issue] = await database.insert(card).values({
      projectId: id, number: 1, rank: 1, title: 'Ship it', backlogSection: 'ready', statusId: await statusIdOf(database, id, 'done')
    }).returning({ id: card.id })
    await database.insert(card).values([
      { projectId: id, number: 2, rank: 2, title: 'One', type: 'task', parentCardId: issue!.id, statusId: await statusIdOf(database, id, 'done') },
      { projectId: id, number: 3, rank: 3, title: 'Two', type: 'task', parentCardId: issue!.id, statusId: await statusIdOf(database, id, 'done') },
      { projectId: id, number: 4, rank: 4, title: 'Open card', statusId: await statusIdOf(database, id, 'in_progress') }
    ])

    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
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
      const [reopened] = await database.select({ status: cardCategory }).from(card).where(eq(card.id, issue!.id))
      return reopened?.status
    }).toBe('todo')

    // A card that was never done shows neither the banner nor Reopen.
    await page.goto(new URL(`/cards/${prefix}-4`, page.url()).href, { waitUntil: 'hydration' })
    await page.locator('[data-card-fields]').waitFor()
    expect(await page.locator('[data-card-completed]').count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Reopen' }).count()).toBe(0)
  })

  describe('completion date', () => {
    const bannerText = (page: Page) =>
      page.locator('[data-card-completed]').textContent().then(text => text?.replace(/\s+/g, ' ').trim())

    async function seedCard(status: 'done' | 'in_progress', doneAt?: string) {
      const { page, projectId } = await seed()
      const [owner] = await database.select({ id: project.ownerId }).from(project).where(eq(project.id, projectId))
      const [issue] = await database.insert(card).values({
        projectId, number: 1, rank: 1, title: 'Ship it', backlogSection: 'ready', statusId: await statusIdOf(database, projectId, status)
      }).returning({ id: card.id })
      if (doneAt) {
        await database.insert(domainEvent).values({
          type: 'card.updated', version: 1, actorId: owner!.id, projectId, aggregateType: 'card', aggregateId: issue!.id,
          payload: { key: `${prefix}-1`, changes: { status: 'done' } }, occurredAt: new Date(doneAt)
        })
      }
      await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
      return page
    }

    test('shows when a done card was completed and keeps it through a title edit', { timeout: 60_000 }, async () => {
      const page = await seedCard('done', '2026-12-09T12:00:00Z')
      await expect.poll(() => bannerText(page)).toBe('Completed Dec 9, 2026 · Nice one.')

      await page.getByRole('heading', { name: 'Ship it', level: 1 }).click()
      await page.locator('[data-card-detail] header').getByRole('textbox').fill('Shipped it')
      await page.getByRole('button', { name: 'Confirm title' }).click()
      await expect.poll(() => page.getByRole('heading', { name: 'Shipped it', level: 1 }).isVisible()).toBe(true)
      expect(await bannerText(page)).toBe('Completed Dec 9, 2026 · Nice one.')
      // The title change is now the latest event: a reload must still derive the move to done.
      await reloadPage(page)
      await expect.poll(() => page.getByRole('heading', { name: 'Shipped it', level: 1 }).isVisible()).toBe(true)
      await expect.poll(() => bannerText(page)).toBe('Completed Dec 9, 2026 · Nice one.')
    })

    test('completing a card shows today without a reload', { timeout: 60_000 }, async () => {
      const page = await seedCard('in_progress')
      await page.locator('[data-status-button]').click()
      await page.getByRole('menuitemcheckbox', { name: 'Done' }).click()
      const today = new Date().toLocaleDateString('en', { month: 'short', day: 'numeric' })
      await expect.poll(() => bannerText(page)).toBe(`Completed ${today} · Nice one.`)
      // The banner is optimistic: let the PATCH land before cleanup removes the rows.
      await expect.poll(async () => (await database.select({ status: cardCategory }).from(card).where(eq(card.projectId, projectId!)))[0]?.status).toBe('done')
    })
  })
})
