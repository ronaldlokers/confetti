import { url } from '@nuxt/test-utils/e2e'
import { and, eq } from 'drizzle-orm'
import { themeColor, setupE2e } from '~~/test/e2e'
import { describe, expect, test } from 'vitest'
import type { E2ePage as Page } from '~~/test/helpers/page'

import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { user } from '~~/server/database/schema/auth'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { insertSectionAt } from '~~/test/helpers/sections'
import { section } from '~~/server/database/schema/section'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

type Seed = Omit<typeof card.$inferInsert, 'projectId' | 'number' | 'rank' | 'statusId'> & { status?: 'todo' | 'in_progress' | 'done' }

// Epics come first (CF-1, CF-2); issues join the epic named by `epic` (1-based index into the epics).
async function seed(epics: Array<string | { title: string, status: 'done' }>, issues: Array<Seed & { epic?: number }>, size = { width: 1280, height: 900 }, timezoneId?: string) {
  const { page, projectId } = await seedCardPage(next => (rows = next), { prefix, context: { timezoneId } })
  const statusId = (status: 'todo' | 'in_progress' | 'done' = 'todo') => statusIdOf(database, projectId, status)
  const created = epics.length
    ? await database.insert(card).values(await Promise.all(epics.map(async (epic, index) => ({ projectId, number: index + 1, rank: index + 1, type: 'epic' as const, title: typeof epic === 'string' ? epic : epic.title, statusId: await statusId(typeof epic === 'string' ? undefined : epic.status) }))))
        .returning({ id: card.id, number: card.number })
    : []
  if (issues.length) {
    await database.insert(card).values(await Promise.all(issues.map(async ({ epic, status, ...values }, index) => ({
      ...values,
      statusId: await statusId(status),
      projectId,
      number: epics.length + index + 1,
      rank: epics.length + index + 1,
      epicId: epic ? created.find(row => row.number === epic)!.id : undefined
    }))))
  }
  await page.setViewportSize(size)
  return { page, projectId, userId: rows.userId! }
}

async function open(page: Page, projectId: string) {
  const path = `/projects/${projectId}`
  await page.goto(url(path), { waitUntil: 'hydration' })
}

const ready = { backlogSection: 'ready' } as const
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

type Move = { number: number, status: 'todo' | 'in_progress' | 'done', ago: number }

// Status changes as the app records them (card.updated with changes.status), at a fixed distance from now.
async function addMoves(projectId: string, actorId: string, moves: Move[]) {
  const cards = await database.select({ id: card.id, number: card.number }).from(card).where(eq(card.projectId, projectId))
  await database.insert(domainEvent).values(moves.map(move => ({
    type: 'card.updated',
    version: 1,
    actorId,
    projectId,
    aggregateType: 'card',
    aggregateId: cards.find(row => row.number === move.number)!.id,
    payload: { key: `${prefix}-${move.number}`, changes: { status: move.status } },
    occurredAt: new Date(Date.now() - move.ago)
  })))
}

const verticalOrder = (page: Page, selectors: string[]) => page.evaluate(
  list => list.map(selector => document.querySelector(selector)!.getBoundingClientRect().top),
  selectors
)
const text = (locator: ReturnType<Page['locator']>) => locator.innerText().then(value => value.replace(/\s+/g, ' ').trim())

describe('project overview', { timeout: 90000 }, async () => {
  await setupE2e()

  test('shows the counts, the epic progress and the cards in progress', async () => {
    const { page, projectId } = await seed(['Board workflow', 'Empty epic'], [
      { title: 'Render columns', epic: 1, status: 'done', ...ready },
      { title: 'Move with keyboard', epic: 1, status: 'in_progress', ...ready },
      { title: 'Drag and drop', epic: 1, status: 'in_progress', ...ready },
      { title: 'Change status', epic: 1 },
      { title: 'Loose in progress', status: 'in_progress' }, // in the Inbox: the panel lists every section
      { title: 'Loose todo' },
      { title: 'Loose done', status: 'done' }
    ])
    await open(page, projectId)

    // Open is everything not done: 3 in progress + 2 to do.
    await expect.poll(() => text(page.locator('[data-overview-counts]:visible'))).toBe('5 open · 3 in progress · 2 done')
    expect(await text(page.locator('h1'))).toBe('Confetti')
    expect(await page.locator('[data-project-switcher]').textContent()).toBe(`${prefix} Confetti`)

    const epics = page.locator('[data-overview-epic]')
    await expect.poll(() => epics.count()).toBe(2)
    expect(await text(epics.nth(0))).toBe('Board workflow 1/4')
    expect(await text(epics.nth(1))).toBe('Empty epic 0/0')
    expect(await epics.nth(0).locator('[data-epic-dot]').evaluate(dot => getComputedStyle(dot).backgroundColor)).toBe(await themeColor(page, '--swatch-orange'))
    expect(await epics.nth(0).getByRole('img').getAttribute('aria-label')).toBe('1 of 4 issues done')

    const cards = page.locator('[data-overview-card]')
    await expect.poll(() => cards.count()).toBe(3)
    // No status events were seeded, so the age falls back to the card's update time: just now.
    await expect.poll(() => text(cards.nth(0))).toBe(`${prefix}-4 today Move with keyboard Board workflow`)
    expect(await text(cards.nth(2))).toBe(`${prefix}-7 today Loose in progress`)
    expect(await cards.nth(0).getAttribute('href')).toBe(`/cards/${prefix}-4`)
    expect(await page.locator('[data-overview-one-card]').count()).toBe(0)
    expect(await page.locator('[data-overview-nothing]').count()).toBe(0)

    await page.locator('[data-overview-epics]').getByRole('link', { name: 'All epics' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}/epics`)
  })

  test('shows at most eight unfinished epics and leaves out finished ones', async () => {
    const { page, projectId } = await seed(
      ['Finished by issues', { title: 'Marked done', status: 'done' }, ...Array.from({ length: 9 }, (_, index) => `Open epic ${index + 1}`)],
      [{ title: 'Only issue', epic: 1, status: 'done' }]
    )
    await open(page, projectId)

    const epics = page.locator('[data-overview-epic]')
    await expect.poll(() => epics.count()).toBe(8)
    expect(await epics.evaluateAll(items => items.map(item => (item as HTMLElement).innerText.replace(/\s+/g, ' ').trim())))
      .toEqual(Array.from({ length: 8 }, (_, index) => `Open epic ${index + 1} 0/0`))
    const more = page.locator('[data-overview-epics]').getByRole('link', { name: 'All epics (9)', exact: true })
    expect(await more.getAttribute('href')).toBe(`/projects/${projectId}/epics`)
  })

  test('says so when every epic is done or there are none', async () => {
    const { page, projectId } = await seed([{ title: 'Marked done', status: 'done' }], [])
    await open(page, projectId)
    const panel = page.locator('[data-overview-epics]')
    await expect.poll(() => text(panel)).toBe('Epic progress All epics All epics are done.')
    expect(await panel.locator('[data-overview-epic]').count()).toBe(0)
  })

  test('with one card in flight it names the next card in Ready', async () => {
    const { page, projectId } = await seed([], [
      { title: 'Refined first', backlogSection: 'refined' },
      { title: 'In flight', status: 'in_progress', ...ready },
      { title: 'Ready next', ...ready },
      { title: 'Ready later', ...ready }
    ])
    await open(page, projectId)

    const note = page.locator('[data-overview-one-card]')
    await expect.poll(() => note.count()).toBe(1)
    expect(await text(note)).toBe(`Only one card in flight. Next up in Ready: ${prefix}-3 Ready next`)
    expect(await note.locator('[data-overview-next]').getAttribute('href')).toBe(`/cards/${prefix}-3`)
  })

  test('with nothing in progress it shows an empty state', async () => {
    const { page, projectId } = await seed([], [{ title: 'Waiting', ...ready }, { title: 'Done', status: 'done', ...ready }])
    await open(page, projectId)

    await expect.poll(() => page.locator('[data-overview-nothing]').count()).toBe(1)
    expect(await text(page.locator('[data-overview-counts]:visible'))).toBe('1 open · 0 in progress · 1 done')
    expect(await page.locator('[data-overview-card]').count()).toBe(0)
    expect(await page.locator('[data-overview-one-card]').count()).toBe(0)
  })

  test('New issue opens the dialog, and the rail Overview link lands here from the epics page', async () => {
    const { page, projectId } = await seed(['Epic'], [])
    await open(page, projectId)
    await page.getByRole('button', { name: /New issue/ }).click()
    await expect.poll(() => page.getByRole('dialog', { name: 'Create a card' }).isVisible()).toBe(true)
    await page.keyboard.press('Escape')

    const path = `/projects/${projectId}/epics`
    await page.goto(url(path), { waitUntil: 'hydration' })
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Overview' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}`)
  })

  test('fits 390px without sideways scrolling', async () => {
    const { page, projectId } = await seed(['A very long epic title that has to wrap on a narrow screen without overflowing'], [
      { title: 'Supercalifragilisticexpialidocious_unbroken_title_that_is_long', epic: 1, status: 'in_progress', ...ready },
      { title: 'Another card', ...ready }
    ], { width: 390, height: 800 })
    await open(page, projectId)

    await expect.poll(() => page.locator('[data-overview-card]').count()).toBe(1)
    await expect.poll(() => page.locator('[data-project-timeline]').getByText('Nothing yet').count()).toBe(1)
    // The dashboard panel scrolls inside the page, so the check covers the document and every ancestor of the content.
    expect(await page.evaluate(() => {
      const wide = [document.scrollingElement!]
      for (let node = document.querySelector('h1')?.parentElement; node; node = node.parentElement) wide.push(node)
      return wide.filter(node => node.scrollWidth > node.clientWidth).map(node => `${node.tagName}.${node.className}`)
    })).toEqual([])
  })

  describe('derived from status events', () => {
    // Twelve open issues: Inbox 3, Refined 1 + the six in progress, Ready 2 (low).
    async function seedBusy(size = { width: 1280, height: 900 }) {
      const base = { backlogSection: 'refined', status: 'in_progress' } as const
      const { page, projectId, userId } = await seed([], [
        { title: 'Inbox one' }, { title: 'Inbox two' }, { title: 'Inbox three' },
        { title: 'Refined one', backlogSection: 'refined' },
        { title: 'Ready one', ...ready }, { title: 'Ready two', ...ready },
        { title: 'Fresh', ...base },
        { title: 'Eight days', ...base },
        { title: 'Six days', ...base },
        { title: 'Three days', ...base },
        { title: 'No event', ...base },
        { title: 'Old no event', ...base, updatedAt: new Date(Date.now() - 9 * DAY) }
      ], size)
      await addMoves(projectId, userId, [
        { number: 10, status: 'in_progress', ago: 3 * DAY },
        { number: 8, status: 'in_progress', ago: 8 * DAY },
        { number: 9, status: 'in_progress', ago: 20 * DAY },
        { number: 9, status: 'todo', ago: 19 * DAY },
        { number: 9, status: 'in_progress', ago: 6 * DAY },
        { number: 7, status: 'in_progress', ago: HOUR }
      ])
      await open(page, projectId)
      await expect.poll(() => page.locator('[data-overview-age]').count()).toBe(6)
      return { page, projectId }
    }

    test('throughput counts the issues done per week, a card reopened and done again once', async () => {
      const { page, projectId, userId } = await seed([{ title: 'Epic', status: 'done' }], [
        ...[2, 3, 4, 5, 6, 7].map(number => ({ title: `Done ${number}`, status: 'done' as const }))
      ])
      await addMoves(projectId, userId, [
        { number: 1, status: 'done', ago: MINUTE }, // an epic: not counted
        { number: 2, status: 'done', ago: MINUTE },
        { number: 3, status: 'done', ago: 2 * MINUTE },
        { number: 4, status: 'done', ago: 5 * MINUTE },
        { number: 4, status: 'todo', ago: 4 * MINUTE },
        { number: 4, status: 'done', ago: 3 * MINUTE },
        { number: 5, status: 'done', ago: 7 * DAY },
        { number: 6, status: 'done', ago: 14 * DAY },
        { number: 7, status: 'done', ago: 14 * DAY }
      ])
      await open(page, projectId)

      const summary = page.locator('[data-throughput-summary]')
      await expect.poll(() => text(summary)).toBe('3 done this week · +2 vs last week')
      const chart = page.getByRole('img', { name: /^Cards done per week/ })
      expect(await chart.getAttribute('aria-label')).toBe('Cards done per week, last 8 weeks, oldest first: 0, 0, 0, 0, 0, 2, 1, and 3 this week')
      const opacities = await chart.locator('rect').evaluateAll(bars => bars.map(bar => bar.getAttribute('opacity')))
      expect(opacities).toEqual(['0.35', '0.35', '0.35', '0.35', '0.35', '0.35', '0.35', '1'])
    })

    test('throughput says when the week is behind the last one', async () => {
      const { page, projectId, userId } = await seed([], [{ title: 'Done last week', status: 'done' }])
      await addMoves(projectId, userId, [{ number: 1, status: 'done', ago: 7 * DAY }])
      await open(page, projectId)
      await expect.poll(() => text(page.locator('[data-throughput-summary]'))).toBe('0 done this week · −1 vs last week')
    })

    test('a project without any done cards reads level and empty', async () => {
      const { page, projectId } = await seed([], [])
      await open(page, projectId)
      await expect.poll(() => text(page.locator('[data-throughput-summary]'))).toBe('0 done this week · same as last week')
      expect(await text(page.locator('[data-overview-done]'))).toContain('Nothing finished yet.')
      expect(await text(page.locator('[data-health-low]'))).toBe('Ready: 0 — refine more work')
    })

    test('backlog health shows the sections and nudges when Ready runs low', async () => {
      const { page, projectId } = await seedBusy()

      const health = page.locator('[data-overview-health]')
      expect(await text(health.locator('[data-health="inbox"]'))).toBe('3 Inbox')
      expect(await text(health.locator('[data-health="refined"]'))).toBe('7 Refined')
      expect(await text(health.locator('[data-health="ready"]'))).toContain('2 Ready')
      expect(await text(health.locator('[data-health="ready"]'))).toContain('running low')
      expect(await health.locator('[data-health-low-icon]').count()).toBe(1)
      expect(await text(health.locator('[data-health-low]'))).toBe('Ready: 2 — refine more work')
      expect(await health.getByRole('link', { name: 'refine more work' }).getAttribute('href')).toBe(`/projects/${projectId}/backlog`)
      expect(await health.locator('[data-health="inbox"]').getAttribute('href')).toBe(`/projects/${projectId}/backlog`)
    })

    test('backlog health shows every stored section by name, in stored order', async () => {
      const { page, projectId } = await seed([], [{ title: 'Ready one', ...ready }])
      const sprintKey = await insertSectionAt(database, projectId, 'Sprint 13', 1)
      await database.update(card).set({ backlogSection: sprintKey }).where(eq(card.projectId, projectId))
      await database.update(section).set({ name: 'Up next' }).where(and(eq(section.projectId, projectId), eq(section.key, 'ready')))
      await open(page, projectId)

      const health = page.locator('[data-overview-health]')
      await expect.poll(() => health.locator('[data-health]').evaluateAll(tiles => tiles.map(tile => tile.getAttribute('data-health'))))
        .toEqual(['ready', sprintKey, 'refined', 'inbox'])
      expect(await text(health.locator(`[data-health="${sprintKey}"]`))).toBe('1 Sprint 13')
      expect(await text(health.locator('[data-health-low]'))).toBe('Up next: 0 — refine more work')
    })

    test('in progress puts the stuck cards first and says how long each has been going', async () => {
      const { page } = await seedBusy()

      expect(await text(page.locator('[data-overview-stuck-summary]'))).toBe('6 cards · 3 over 5 days')
      const cards = page.locator('[data-overview-card]')
      expect(await cards.evaluateAll(items => items.map(item => (item as HTMLElement).innerText.replace(/\s+/g, ' ').trim()))).toEqual([
        `${prefix}-12 in progress 9 days Old no event`, // no event: since the last update
        `${prefix}-8 in progress 8 days Eight days`,
        `${prefix}-9 in progress 6 days Six days`, // reopened once: the latest move counts
        `${prefix}-7 today Fresh`, // the rest by rank, not by age
        `${prefix}-10 3 days Three days`,
        `${prefix}-11 today No event`
      ])
      expect(await cards.evaluateAll(items => items.map(item => item.hasAttribute('data-stuck')))).toEqual([true, true, true, false, false, false])
    })

    test('recently done lists the last five issues still done, newest first, by day in the user zone', async () => {
      const timeZone = 'Pacific/Auckland'
      const { page, projectId, userId } = await seed(['Board workflow'], [
        { title: 'Done A', epic: 1, status: 'done' },
        { title: 'Done H', status: 'done' },
        { title: 'Done B', status: 'done' },
        { title: 'Done C', status: 'done' },
        { title: 'Done D', status: 'done' },
        { title: 'Done E', status: 'done' },
        { title: 'Reopened' }
      ], undefined, timeZone)
      await addMoves(projectId, userId, [
        { number: 2, status: 'done', ago: MINUTE },
        { number: 3, status: 'done', ago: 30 * MINUTE },
        { number: 3, status: 'todo', ago: 20 * MINUTE },
        { number: 3, status: 'done', ago: 10 * MINUTE },
        { number: 4, status: 'done', ago: DAY },
        { number: 5, status: 'done', ago: 10 * DAY },
        { number: 6, status: 'done', ago: 11 * DAY },
        { number: 7, status: 'done', ago: 12 * DAY },
        { number: 8, status: 'done', ago: 5 * MINUTE },
        { number: 8, status: 'todo', ago: 4 * MINUTE }
      ])
      await open(page, projectId)

      // Like the app, the year shows when it is not the current one in that zone.
      const year = (date: Date) => new Intl.DateTimeFormat('en', { year: 'numeric', timeZone }).format(date)
      const label = (daysAgo: number) => {
        const date = new Date(Date.now() - daysAgo * DAY)
        return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: year(date) === year(new Date()) ? undefined : 'numeric', timeZone }).format(date)
      }
      const rows = page.locator('[data-overview-done-card]')
      await expect.poll(() => rows.count()).toBe(5)
      expect(await rows.evaluateAll(items => items.map(item => (item as HTMLElement).innerText.replace(/\s+/g, ' ').trim()))).toEqual([
        `Board workflow: ${prefix}-2 Done A today`,
        `${prefix}-3 Done H today`,
        `${prefix}-4 Done B yesterday`,
        `${prefix}-5 Done C ${label(10)}`,
        `${prefix}-6 Done D ${label(11)}`
      ])
      expect(await rows.nth(0).getByRole('link').getAttribute('href')).toBe(`/cards/${prefix}-2`)
      expect(await rows.nth(0).locator('span.rounded-full').evaluate(dot => getComputedStyle(dot).backgroundColor)).toBe(await themeColor(page, '--swatch-orange'))
    })

    test('stacks health, in progress and recently done on the right of the timeline, throughput above the epics', async () => {
      const { page } = await seedBusy()
      await expect.poll(() => page.locator('[data-project-timeline]').getByText('Nothing yet').count()).toBe(0)

      const [throughput, epics, health, progress, done, timeline] = await page.evaluate(
        list => list.map((selector) => {
          const box = document.querySelector(selector)!.getBoundingClientRect()
          return { top: box.top, left: box.left }
        }),
        ['[data-overview-throughput]', '[data-overview-epics]', '[data-overview-health]', '[data-overview-in-progress]', '[data-overview-done]', '[data-project-timeline]']
      )
      expect(throughput!.top).toBeLessThan(epics!.top)
      expect(epics!.top).toBeLessThan(health!.top)
      expect(health!.top).toBeLessThan(progress!.top)
      expect(progress!.top).toBeLessThan(done!.top)
      expect(timeline!.left).toBeLessThan(health!.left)
      expect(health!.left).toBe(progress!.left)
      expect(progress!.left).toBe(done!.left)
    })

    test('on a phone the blocks run counts, throughput, health, in progress, epics, recently done, timeline without scrolling sideways', async () => {
      const { page } = await seedBusy({ width: 390, height: 800 })

      const tops = await verticalOrder(page, [
        '[data-overview-counts]', '[data-overview-throughput]', '[data-overview-health]', '[data-overview-in-progress]',
        '[data-overview-epics]', '[data-overview-done]', '[data-project-timeline]'
      ])
      expect(tops).toEqual(tops.toSorted((a, b) => a - b))
      expect(new Set(tops).size).toBe(7)
      expect(await page.evaluate(() => {
        const wide = [document.scrollingElement!]
        for (let node = document.querySelector('h1')?.parentElement; node; node = node.parentElement) wide.push(node)
        return wide.filter(node => node.scrollWidth > node.clientWidth).map(node => `${node.tagName}.${node.className}`)
      })).toEqual([])
    })
  })

  test('the overview endpoint answers 404 for a project of someone else', async () => {
    const { page, projectId } = await seed([], [])
    // A second owner; this test removes them itself because the file's cleanup tracks one account.
    let other: CreatedRows = {}
    const otherPage = await seedCardPage(next => (other = next))
    await open(page, projectId)

    const request = (id: string, query = '') => page.evaluate(async ([id, query]) => {
      const response = await fetch(`/api/v1/projects/${id}/overview${query}`)
      return { status: response.status, body: await response.json() as { throughput?: unknown[] } }
    }, [id, query] as const)

    try {
      expect((await request(otherPage.projectId)).status).toBe(404)
      const own = await request(projectId, '?tz=Not%2FAZone')
      expect(own.status).toBe(200)
      expect(own.body.throughput).toHaveLength(8)
    } finally {
      await otherPage.page.close()
      await database.delete(card).where(eq(card.projectId, otherPage.projectId))
      await database.delete(project).where(eq(project.id, otherPage.projectId))
      await database.delete(user).where(eq(user.email, other.email!))
    }
  })
})
