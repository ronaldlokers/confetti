import { url } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { statusIdOf } from '~~/test/helpers/status'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

const zone = 'Asia/Tokyo'
// Whole days back from today.
const at = (daysAgo: number, hour: number, minute = 0) => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysAgo, hour, minute))
}
const yearIn = (date: Date) => new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: zone }).format(date)
// The app adds the year to a day in an earlier year, which these are in the first weeks of January.
const dayHeading = (date: Date) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: yearIn(date) === yearIn(new Date()) ? undefined : 'numeric', timeZone: zone }).format(date)
const created = { description: null, backlogSection: 'inbox', status: 'todo', rank: 1 }

type Base = { actorId: string, projectId: string, aggregateType: 'card', version: 1 }

async function seed(events: (base: Base, ids: Record<number, string>) => (typeof domainEvent.$inferInsert)[]) {
  const { page, projectId } = await seedCardPage(next => (rows = next), { prefix, context: { timezoneId: zone } })
  const [owner] = await database.select({ id: user.id }).from(user).where(eq(user.email, rows.email!))
  const inserted = await database.insert(card).values([
    { projectId, number: 1, rank: 1, title: 'Board workflow', type: 'epic' },
    { projectId, number: 2, rank: 2, title: 'Card editing', type: 'epic' },
    { projectId, number: 3, rank: 3, title: 'Backlog navigation', type: 'epic' },
    { projectId, number: 4, rank: 4, title: 'Query card events', backlogSection: 'ready', statusId: await statusIdOf(database, projectId, 'in_progress') },
    { projectId, number: 5, rank: 5, title: 'Support images', backlogSection: 'ready' }
  ]).returning({ id: card.id, number: card.number })
  const ids = Object.fromEntries(inserted.map(row => [row.number, row.id]))
  const base = { actorId: owner!.id, projectId, aggregateType: 'card' as const, version: 1 as const }
  await database.insert(domainEvent).values(events(base, ids))
  return { page, projectId }
}

const open = async (page: Page, projectId: string) => {
  const path = `/projects/${projectId}`
  await page.goto(url(path), { waitUntil: 'hydration' })
}

const lines = (page: Page) => page.locator('[data-project-timeline] [data-activity-entry]')
// Card ids are free, so a deleted card is one with an event but no row.
const goneId = '5f2c1a9e-0000-4000-8000-00000000dead'

const cardEvent = (base: Base, n: number, type: string, payload: Record<string, unknown>, occurredAt: Date, aggregateId: string) =>
  ({ ...base, id: `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`, aggregateId, type, payload, occurredAt })
const projectCreated = (base: Base, occurredAt: Date) =>
  ({ ...base, id: 'a0000000-0000-4000-8000-0000000fffff', aggregateType: 'project', aggregateId: base.projectId, type: 'project.created', payload: { name: 'Confetti', prefix }, occurredAt })
const filler = (base: Base, ids: Record<number, string>, n: number, occurredAt: Date) =>
  cardEvent(base, 100 + n, 'card.updated', { key: `${prefix}-4`, changes: { title: `Filler ${n}` } }, occurredAt, ids[4]!)

describe('project overview timeline', { timeout: 90000 }, async () => {
  await setupE2e()

  test('shows grouped, linked and merged activity, pages back to the start of the project', async () => {
    const { page, projectId } = await seed((base, ids) => [
      cardEvent(base, 1, 'card.updated', { key: `${prefix}-5`, changes: { status: 'in_progress', statusName: 'Review' }, previous: { status: 'todo', statusName: 'Backlog' } }, at(1, 14, 0), ids[5]!),
      cardEvent(base, 2, 'card.updated', { key: `${prefix}-4`, changes: { status: 'done' }, previous: { status: 'in_progress' } }, at(1, 13, 40), ids[4]!),
      ...[1, 2, 3].map(number => cardEvent(base, 2 + number, 'card.created', { ...created, key: `${prefix}-${number}`, title: `T${number}`, type: 'epic' }, at(1, 10, number * 4), ids[number]!)),
      cardEvent(base, 6, 'card.moved', { key: `${prefix}-9`, previousBacklogSection: 'inbox', backlogSection: 'ready', previousRank: 1, rank: 2 }, at(2, 9, 0), goneId),
      // 16:30 UTC is already the next day in Tokyo (a zone without daylight saving), so it shares the heading above.
      cardEvent(base, 7, 'card.created', { ...created, key: `${prefix}-5`, title: 'Support images' }, at(3, 16, 30), ids[5]!),
      ...Array.from({ length: 15 }, (_, index) => filler(base, ids, index + 1, at(10, index))),
      projectCreated(base, at(20, 10, 0))
    ])
    await open(page, projectId)

    // Newest page: 20 events, merged into 18 lines; the start of the project is still unloaded.
    const timeline = page.locator('[data-project-timeline]')
    await expect.poll(() => lines(page).count()).toBe(18)
    expect(await timeline.getByRole('heading', { level: 3 }).allTextContents()).toEqual([
      dayHeading(at(1, 12)), dayHeading(at(2, 9)), dayHeading(at(10, 12))
    ])
    const text = async (index: number) => (await lines(page).nth(index).innerText()).replace(/\s+/g, ' ').trim()
    expect(await text(0)).toBe(`PO Project Owner moved ${prefix}-5 Support images from Backlog to Review 11:00 PM`)
    expect(await text(1)).toBe(`PO Project Owner completed ${prefix}-4 Query card events 10:40 PM`)
    expect(await text(2)).toBe(`PO Project Owner created 3 epics: ${prefix}-1, ${prefix}-2, ${prefix}-3 7:12 PM`)
    expect(await text(3)).toBe(`PO Project Owner moved ${prefix}-9 to Ready 6:00 PM`)
    expect(await text(4)).toBe(`PO Project Owner created ${prefix}-5 Support images in Inbox 1:30 AM`)

    // Links go to the card page, the deleted card is plain text, the merged line links every card by key.
    const link = (index: number, name: string) => lines(page).nth(index).getByRole('link', { name, exact: true })
    expect(await link(0, `${prefix}-5 Support images`).getAttribute('href')).toBe(`/cards/${prefix}-5`)
    expect(await lines(page).nth(2).getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))))
      .toEqual([`/cards/${prefix}-1`, `/cards/${prefix}-2`, `/cards/${prefix}-3`])
    expect(await link(2, `${prefix}-1`).getAttribute('title')).toBe(`${prefix}-1 Board workflow`)
    expect(await lines(page).nth(3).getByRole('link').count()).toBe(0)
    expect(await lines(page).nth(0).locator('[data-activity-status-pill]').allTextContents()).toEqual(['Backlog', 'Review'])
    await link(0, `${prefix}-5 Support images`).click()
    await page.waitForURL(`**/cards/${prefix}-5`)
    await page.goBack()

    // The start of the project closes the timeline only once the earlier page is loaded.
    await expect.poll(() => lines(page).count()).toBe(18)
    expect(await page.getByText('Start of project').count()).toBe(0)
    expect(await page.getByText('“Filler 1”').count()).toBe(0)
    await page.getByRole('button', { name: 'Show earlier activity' }).click()
    await expect.poll(() => lines(page).count()).toBe(20)
    expect(await lines(page).last().innerText()).toContain('renamed')
    const start = page.locator('[data-timeline-start]')
    await expect.poll(() => start.count()).toBe(1)
    expect((await start.innerText()).replace(/\s+/g, ' ')).toContain(`Project Owner created the project Confetti with prefix ${prefix}`)
    expect(await start.getByRole('link', { name: 'Confetti' }).getAttribute('href')).toBe(`/projects/${projectId}`)
    expect(await page.getByRole('button', { name: 'Show earlier activity' }).count()).toBe(0)
  })

  test('keeps the start of the project at the bottom while earlier pages remain', async () => {
    // Backdated events older than the project's creation: the creation event lands on the first page.
    const { page, projectId } = await seed((base, ids) => [
      ...Array.from({ length: 16 }, (_, index) => filler(base, ids, index + 1, at(5, index))),
      projectCreated(base, at(6, 10, 0)),
      ...Array.from({ length: 6 }, (_, index) => filler(base, ids, index + 20, at(7, index)))
    ])
    await open(page, projectId)

    await expect.poll(() => lines(page).count()).toBe(19)
    expect(await page.getByText('Start of project').count()).toBe(0)
    await page.getByRole('button', { name: 'Show earlier activity' }).click()
    await expect.poll(() => lines(page).count()).toBe(22)
    expect(await page.getByText('Start of project').count()).toBe(1)
    expect(await page.locator('[data-timeline-start]').count()).toBe(1)
  })

  test('shows an error with a retry when the timeline cannot be loaded', async () => {
    const { page, projectId } = await seed(base => [projectCreated(base, at(2, 10, 0))])
    let failing = true
    await page.route('**/api/v1/projects/*/timeline*', route => failing
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"statusCode":500}' })
      : route.continue())
    await open(page, projectId)

    const alert = page.getByRole('alert').filter({ hasText: 'Couldn\'t load the timeline.' })
    await expect.poll(() => alert.count()).toBe(1)
    failing = false
    await alert.getByRole('button', { name: 'Retry' }).click()
    await expect.poll(() => page.locator('[data-timeline-start]').count()).toBe(1)
    expect(await alert.count()).toBe(0)
  })
})
