/// <reference types="node" />
import { env } from 'node:process'

import { createPage, setup } from '@nuxt/test-utils/e2e'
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
  await setup({ browser: true })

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

    await page.goto(new URL(`/projects/${projectId}`, page.url()).href)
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

    await page.goto(new URL(`/projects/${projectId}?card=CF-1`, page.url()).href)
    const list = page.getByRole('region', { name: 'Subtasks' }).getByRole('list')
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
    await page.goto(new URL(`/projects/${projectId}`, page.url()).href)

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
    await page.goto(new URL(`/projects/${projectId}`, page.url()).href)
    await expect.poll(() => page.locator('[data-backlog-list]').isVisible()).toBe(true)

    const readySectionToggle = ready.getByRole('button', { name: /Ready/ })
    await readySectionToggle.click()
    await expect.poll(
      () => ready.getByRole('link').first().isVisible()
    ).toBe(false)
    await readySectionToggle.click()
    await expect.poll(
      () => ready.getByRole('link').first().isVisible()
    ).toBe(true)

    const readyRefinedBoundary = page.locator('[data-backlog-boundary="ready-refined"]')
    await readyRefinedBoundary.focus()
    await page.keyboard.press('ArrowDown')
    await expect.poll(
      () => ready.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual([
      'CF-2: Ready first, To do',
      'CF-1: Ready later, To do',
      'CF-3: Refined work, In progress'
    ])

    await expect.poll(
      () => page.getByRole('button', { name: 'Move CF-3' }).isEnabled()
    ).toBe(true)

    await page.keyboard.press('ArrowUp')
    await expect.poll(
      () => refined.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual(['CF-3: Refined work, In progress'])

    await page.getByRole('button', { name: 'Move CF-3' }).click()
    await page.getByRole('menuitem', { name: 'Move to Ready' }).click()
    await expect.poll(
      () => ready.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual([
      'CF-2: Ready first, To do',
      'CF-1: Ready later, To do',
      'CF-3: Refined work, In progress'
    ])

    await page.getByRole('button', { name: 'Move CF-3' }).click()
    await page.getByRole('menuitem', { name: 'Move to Refined' }).click()
    await expect.poll(
      () => page.getByRole('button', { name: 'Move CF-3' }).isEnabled()
    ).toBe(true)
    await page.getByRole('button', { name: 'Move CF-3' }).click()
    await page.getByRole('menuitem', { name: 'Move up' }).click()
    await expect.poll(
      () => ready.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual([
      'CF-2: Ready first, To do',
      'CF-1: Ready later, To do',
      'CF-3: Refined work, In progress'
    ])

    await page.getByRole('button', { name: 'Move CF-3' }).click()
    await page.getByRole('menuitem', { name: 'Move to Refined' }).click()
    await expect.poll(
      () => refined.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual(['CF-3: Refined work, In progress'])

    await inbox.getByRole('button', { name: 'Create' }).click()
    await page.getByLabel('Title').fill('Inline card')
    await page.getByLabel('Title').press('Enter')

    await expect.poll(
      () => inbox.getByRole('link', { name: 'CF-5: Inline card, To do' }).isVisible()
    ).toBe(true)
    const createdCardLink = inbox.getByRole('link', { name: 'CF-5: Inline card, To do' })
    await expect.poll(() => createdCardLink.getAttribute('href')).toBe('/cards/CF-5')
    const createdCardRow = inbox.locator('[data-card-row="CF-5"]').locator('xpath=ancestor::tr')
    await expect.poll(() => createdCardRow.getAttribute('style')).toContain('background-color')
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}`)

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
    await expect.poll(
      () => cardDetail.getByRole('link', { name: 'CF-5' }).getAttribute('href')
    ).toBe('/cards/CF-5')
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
    await cardDetail.getByRole('link', { name: 'CF-5' }).click()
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
})
