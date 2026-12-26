import { themeColor, setupE2e } from '~~/test/e2e'
import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { openBacklogPage } from '~~/test/helpers/backlog-page'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage, reloadPage, waitForIdle } from '~~/test/helpers/page'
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

describe('backlog sections and layout', async () => {
  await setupE2e()

  const openBacklog = (sections: Array<[string]>) => openBacklogPage(sections, track, prefix)

  test('shows its workflow and creates a card', { timeout: 60_000 }, async () => {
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

    const [created] = await database
      .insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning({ id: project.id })
    await syncProjectOwners(database)

    if (!created) {
      throw new Error('Project was not returned after creation')
    }

    await createDefaultSections(database, created.id)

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
        statusId: await statusIdOf(database, projectId, 'in_progress')
      },
      {
        projectId,
        number: 4,
        rank: 4,
        title: 'Completed work',
        statusId: await statusIdOf(database, projectId, 'done')
      }
    ])
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })

    await expect.poll(
      () => page.getByRole('heading', { name: 'Confetti', level: 1 }).isVisible()
    ).toBe(true)
    const sidebar = page.getByRole('navigation', { name: 'Main navigation' })
    const plan = page.getByRole('navigation', { name: 'Plan' })
    await expect.poll(
      () => page.locator('[data-project-switcher]').textContent()
    ).toBe(`${prefix} Confetti`)
    await expect.poll(
      () => plan.getByRole('link', { name: 'Backlog' }).getAttribute('aria-current')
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
    ).toEqual([`${prefix}-2: Ready first, To do`, `${prefix}-1: Ready later, To do`])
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
    ).toEqual([`${prefix}-2`, `${prefix}-1`])
    await expect.poll(
      () => board.locator('[data-board-column="in_progress"] [data-board-card]').count()
    ).toBe(0)
    // Columns use the design "surface" and cards the "raised" tone, in both colour modes.
    const boardColours = () => board.evaluate((el) => {
      const column = el.querySelector('[data-board-column="todo"]')!
      const card = column.querySelector('[data-board-card]')!
      return [getComputedStyle(column).backgroundColor, getComputedStyle(card).backgroundColor]
    })
    for (const mode of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: mode })
      await page.locator(`html.${mode}`).waitFor({ state: 'attached' })
      await expect.poll(boardColours).toEqual([await themeColor(page, '--ui-bg-elevated'), await themeColor(page, '--ui-bg-accented')])
    }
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
    await fire(`[data-board-card="${prefix}-1"]`, 'dragstart')
    await fire(`[data-board-card="${prefix}-2"]`, 'dragover')
    await expect.poll(() => slots('[data-board-drop-slot]')).toEqual([
      { text: `Drop ${prefix}-1 here`, next: `${prefix}-2`, hidden: 'true' }
    ])
    await fire('[data-board-column="in_progress"]', 'dragover')
    await expect.poll(() => slots('[data-board-column="in_progress"] [data-board-drop-slot]')).toEqual([
      { text: `Drop ${prefix}-1 here`, next: null, hidden: 'true' }
    ])
    await expect.poll(() => board.locator('[data-board-drop-slot]').count()).toBe(1)
    await fire(`[data-board-card="${prefix}-1"]`, 'dragend')
    await expect.poll(() => board.locator('[data-board-drop-slot]').count()).toBe(0)
    const columnTops = () => board.locator('[data-board-column]').evaluateAll(
      columns => columns.map(column => Math.round(column.getBoundingClientRect().top))
    )
    const ownerProjectId = created.id
    const doneId = await statusIdOf(database, ownerProjectId, 'done')
    const finished = await database.insert(card).values(Array.from({ length: 25 }, (_, index) => ({
      projectId: ownerProjectId,
      number: 100 + index,
      rank: 100 + index,
      title: `Finished ${index}`,
      backlogSection: 'ready' as const,
      statusId: doneId
    }))).returning({ id: card.id, number: card.number })
    // The Done column only lists recently finished cards, so each of these was finished just now.
    await database.insert(domainEvent).values(finished.map(row => ({
      type: 'card.updated',
      version: 1,
      actorId: userId!,
      projectId: ownerProjectId,
      aggregateType: 'card',
      aggregateId: row.id,
      payload: { key: `${prefix}-${row.number}`, changes: { status: 'done' } },
      occurredAt: new Date()
    })))
    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href, { waitUntil: 'hydration' })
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
    await database.delete(card).where(and(eq(card.projectId, ownerProjectId), eq(card.statusId, doneId), eq(card.backlogSection, 'ready')))
    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href, { waitUntil: 'hydration' })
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
      () => board.locator(`[data-board-card="${prefix}-2"] [data-card-key]`).textContent()
    ).toBe(`${prefix}-2`)
    await expect.poll(
      () => board.locator(`[data-board-card="${prefix}-2"] [data-card-epic]`).count()
    ).toBe(0)
    await sidebar.getByRole('link', { name: 'Plan' }).click()
    await expect.poll(() => backlog.isVisible()).toBe(true)

    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href, { waitUntil: 'hydration' })
    await expect.poll(() => page.locator('[data-board-list]').isVisible()).toBe(true)
    await expect.poll(() => page.locator('[data-backlog-list]').count()).toBe(0)
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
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
      `${prefix}-2: Ready first, To do`,
      `${prefix}-1: Ready later, To do`,
      `${prefix}-3: Refined work, In progress`
    ])

    await readyRefinedBoundary.focus()
    await pressAndSettle('ArrowUp')
    await expect.poll(
      () => refined.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual([`${prefix}-3: Refined work, In progress`])

    await readyRefinedBoundary.focus()
    await pressAndSettle('ArrowDown')
    await expect.poll(
      () => ready.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual([
      `${prefix}-2: Ready first, To do`,
      `${prefix}-1: Ready later, To do`,
      `${prefix}-3: Refined work, In progress`
    ])

    await readyRefinedBoundary.focus()
    await pressAndSettle('ArrowUp')
    await expect.poll(
      () => refined.getByRole('link').evaluateAll(
        links => links.map(link => link.getAttribute('aria-label'))
      )
    ).toEqual([`${prefix}-3: Refined work, In progress`])

    await inbox.getByRole('button', { name: 'Add issue to Inbox' }).click()
    await page.getByLabel('Title').fill('Inline card')
    await page.getByLabel('Title').press('Enter')

    await expect.poll(
      () => inbox.getByRole('link', { name: `${prefix}-5: Inline card, To do` }).isVisible()
    ).toBe(true)
    const createdCardLink = inbox.getByRole('link', { name: `${prefix}-5: Inline card, To do` })
    await expect.poll(() => createdCardLink.getAttribute('href')).toBe(`/cards/${prefix}-5`)
    const createdCardRow = inbox.locator(`[data-card-row="${prefix}-5"]`).locator('xpath=ancestor::tr')
    await expect.poll(() => createdCardRow.getAttribute('style')).toContain('background-color')
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}/backlog`)

    await createdCardRow.getByRole('button', { name: `Change the status of ${prefix}-5` }).click()
    await page.getByRole('menuitemcheckbox', { name: 'In progress' }).click()
    await expect.poll(
      () => inbox.getByRole('link', { name: `${prefix}-5: Inline card, In progress` }).isVisible()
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

    await refined.locator(`[data-card-row="${prefix}-3"]`).dragTo(
      ready.locator(`[data-card-row="${prefix}-2"]`).first()
    )
    await expect.poll(
      () => ready.getByRole('link').first().getAttribute('aria-label')
    ).toBe(`${prefix}-3: Refined work, In progress`)
    await expect.poll(
      () => refined.getByRole('link').count()
    ).toBe(0)

    // Narrow enough for the slideover rather than the docked panel.
    await page.setViewportSize({ width: 1200, height: 900 })
    await page.getByRole('link', { name: `${prefix}-5: Inline card, In progress` }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe(`${prefix}-5`)
    const cardDetail = page.locator('[data-card-detail]')
    await expect.poll(() => cardDetail.getByText('Inline card', { exact: true }).isVisible()).toBe(true)
    const openCardPage = page.getByRole('dialog').getByRole('link', { name: 'Open page' })
    await expect.poll(() => openCardPage.getAttribute('href')).toBe(`/cards/${prefix}-5`)
    await cardDetail.getByRole('heading', { name: 'Inline card', level: 1 }).click()
    await cardDetail.getByRole('textbox').fill('Updated from detail panel')
    await cardDetail.getByRole('button', { name: 'Confirm title' }).click()
    await expect.poll(
      () => cardDetail.getByRole('heading', { name: 'Updated from detail panel', level: 1 }).isVisible()
    ).toBe(true)
    await page.getByRole('button', { name: 'Close card details' }).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBeNull()
    await expect.poll(
      () => inbox.getByRole('link', { name: `${prefix}-5: Updated from detail panel, In progress` }).isVisible()
    ).toBe(true)
    await page.getByRole('link', { name: `${prefix}-5: Updated from detail panel, In progress` }).click()
    await openCardPage.click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/cards/${prefix}-5`)

    // A card dropped in the gap above another card lands right there (cards 201-206 are this scenario's own).
    const inProgressId = await statusIdOf(database, created.id, 'in_progress')
    await database.insert(card).values([1, 2, 3, 4, 5, 6].map(index => ({
      projectId: created.id,
      number: 200 + index,
      rank: 200 + index,
      title: `Drop ${index}`,
      backlogSection: 'ready' as const,
      ...(index > 4 ? { statusId: inProgressId } : {})
    })))
    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href, { waitUntil: 'hydration' })
    const ownCards = (status: string) => page.locator(`[data-board-column="${status}"] [data-board-card]`)
      .evaluateAll(cards => cards.map(item => item.getAttribute('data-board-card')).filter(key => /^[A-Z0-9]+-2\d\d$/.test(key ?? '')))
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
    await expect.poll(() => ownCards('todo')).toEqual([`${prefix}-201`, `${prefix}-202`, `${prefix}-203`, `${prefix}-204`])
    await waitForIdle(page)

    await move(`${prefix}-205`, `${prefix}-202`)
    await expect.poll(() => ownCards('todo')).toEqual([`${prefix}-201`, `${prefix}-205`, `${prefix}-202`, `${prefix}-203`, `${prefix}-204`])
    await expect.poll(() => ownCards('in_progress')).toEqual([`${prefix}-206`])

    await move(`${prefix}-201`, `${prefix}-203`)
    await expect.poll(() => ownCards('todo')).toEqual([`${prefix}-205`, `${prefix}-202`, `${prefix}-201`, `${prefix}-203`, `${prefix}-204`])

    await reloadPage(page)
    await expect.poll(() => ownCards('todo')).toEqual([`${prefix}-205`, `${prefix}-202`, `${prefix}-201`, `${prefix}-203`, `${prefix}-204`])
  })

  test('lays the backlog out as two-line rows on a phone and keeps opening and reordering working', { timeout: 60_000 }, async () => {
    const page = await openBacklog([['ready'], ['ready'], ['ready'], ['inbox']])
    await database.update(card).set({
      title: 'A card with a very long title that has to truncate on a phone screen',
      statusId: await statusIdOf(database, projectId!, 'in_progress')
    }).where(and(eq(card.projectId, projectId!), eq(card.number, 1)))
    await page.setViewportSize({ width: 390, height: 844 })
    await reloadPage(page)

    const ready = page.locator('[data-backlog-section="ready"]')
    const row = ready.locator(`tr:has([data-card-row="${prefix}-1"])`)
    await expect.poll(() => row.isVisible()).toBe(true)
    const boxOf = async (selector: string) => (await row.locator(selector).first().boundingBox())!
    const key = await boxOf('[data-key-prefix]')
    const pill = await boxOf('[data-status-pill]')
    const title = await boxOf(`[data-card-key="${prefix}-1"]`)
    // Key and status share the first line, the title sits below them.
    expect(Math.abs(key.y - pill.y)).toBeLessThan(16)
    expect(title.y).toBeGreaterThanOrEqual(key.y + key.height)
    expect(title.y).toBeGreaterThanOrEqual(pill.y + pill.height)
    expect(pill.x + pill.width).toBeLessThanOrEqual(390)
    expect(title.x + title.width).toBeLessThanOrEqual(390)
    expect(await row.locator('[data-status-label]').textContent()).toBe('In progress')
    expect((await boxOf('[data-status-label]')).width).toBeGreaterThan(20)
    // The label keeps the same room on both sides inside its pill, and is cut off when too long.
    const label = await boxOf('[data-status-label]')
    const icon = await boxOf('[data-status-pill] > :first-child')
    expect(icon.x - pill.x).toBeGreaterThanOrEqual(8)
    expect(pill.x + pill.width - label.x - label.width).toBeCloseTo(icon.x - pill.x, 0)
    expect(await row.locator('[data-status-label]').evaluate(el => getComputedStyle(el).textOverflow)).toBe('ellipsis')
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
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])
    const handle = ready.getByRole('button', { name: `Reorder ${prefix}-1` })
    expect(await handle.isVisible()).toBe(true)
    await handle.focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-1`, `${prefix}-3`])
    const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/position'))
    await page.keyboard.press('Enter')
    await saved
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-1`, `${prefix}-3`])

    // Tapping a title opens the card.
    await page.locator(`[data-card-key="${prefix}-3"]`).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe(`${prefix}-3`)
    await expect.poll(() => page.getByRole('dialog').isVisible()).toBe(true)
  })
})
