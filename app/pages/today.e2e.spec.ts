import { asc, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { cardReminder } from '~~/server/database/schema/card-reminder'
import { createReminder } from '~~/server/services/cards/card-reminders'
import { createCard } from '~~/server/services/cards/create-card'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { violations } from '~~/test/helpers/axe'
import { seedCardPage } from '~~/test/helpers/card-page'
import { waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

let created: CreatedRows = {}

registerCleanup(() => {
  const rows = created
  created = {}
  return rows
})

const zone = 'Europe/Amsterdam'
const day = 86_400_000

describe('the Today page', { timeout: 90_000 }, async () => {
  await setupE2e()

  async function seed(size = { width: 1280, height: 900 }) {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage((rows) => {
      created = rows
    }, { prefix, context: { timezoneId: zone, viewport: size } })
    const ownerId = created.userId!
    const remind = async (title: string, at: number) => {
      const { key } = await createCard(database, ownerId, projectId, { title, description: null, backlogSection: 'ready' })
      await createReminder(database, ownerId, key, { at: new Date(at).toISOString(), timeZone: zone, note: `Note on ${title}` })
      return key
    }
    const open = async () => {
      await page.goto(new URL('/today', page.url()).href, { waitUntil: 'hydration' })
      await waitForIdle(page)
    }
    const stored = () => database.select({ title: card.title, dueAt: cardReminder.dueAt, completedAt: cardReminder.completedAt })
      .from(cardReminder).innerJoin(card, eq(cardReminder.cardId, card.id)).where(eq(card.projectId, projectId)).orderBy(asc(card.number))
    return { page, projectId, ownerId, prefix, remind, open, stored }
  }

  const rows = (page: Awaited<ReturnType<typeof seed>>['page'], name: string) =>
    page.locator(`main section[aria-label="${name}"] [data-reminder]`)

  const todayLink = (page: Awaited<ReturnType<typeof seed>>['page'], name = 'Today') =>
    page.getByRole('link', { name, exact: true })

  test('shows what is due above what is coming, and completes and snoozes it', async () => {
    const { page, prefix, remind, open, stored } = await seed()
    const late = await remind('Order cake', Date.now() - 3 * day)
    const next = await remind('Book DJ', Date.now() + 10 * day)
    await open()
    const due = rows(page, 'Confetti')
    const upcoming = rows(page, 'Upcoming, Confetti')
    expect(await due.count()).toBe(1)
    expect(await due.innerText()).toContain('Order cake')
    expect(await due.innerText()).toContain('Overdue')
    expect(await upcoming.count()).toBe(1)
    expect(await upcoming.innerText()).toContain('Book DJ')
    await expect.poll(() => todayLink(page, 'Today, 1 due').count()).toBe(1)
    expect(await violations(page)).toEqual([])

    await page.getByRole('button', { name: `Snooze reminder on ${late}` }).click()
    await page.getByRole('menuitem', { name: /Next week/ }).click()
    await expect.poll(() => page.locator('main').innerText()).toContain('Nothing due')
    expect(await upcoming.count()).toBe(2)
    await expect.poll(() => todayLink(page).innerText()).toBe('')
    expect((await stored())[0]!.dueAt!.getTime()).toBeGreaterThan(Date.now())

    await page.getByRole('button', { name: `Complete reminder on ${next}` }).click()
    await expect.poll(() => upcoming.count()).toBe(1)
    expect((await stored())[1]!.completedAt).not.toBeNull()

    expect(await page.getByRole('link', { name: `${prefix}-1 Order cake` }).getAttribute('href')).toBe(`/cards/${late}`)
  })

  test('follows changes made elsewhere and is one click away in the top bar', async () => {
    const { page, remind } = await seed({ width: 390, height: 844 })
    // The layout opens the live connection once, while the first page loads.
    const ready = page.waitForResponse(response => response.url().endsWith('/api/v1/live'))
    await page.goto(new URL('/', page.url()).href, { waitUntil: 'hydration' })
    await page.getByRole('link', { name: 'Today', exact: true }).click()
    await ready
    await expect.poll(() => page.locator('main').innerText()).toContain('Nothing due')
    // Nothing in flight, so only the live signal can bring the new reminder in.
    await waitForIdle(page)

    const key = await remind('Order cake', Date.now() - day)
    await expect.poll(() => rows(page, 'Confetti').count()).toBe(1)
    await expect.poll(() => todayLink(page, 'Today, 1 due').count()).toBe(1)
    await page.getByRole('button', { name: `Done reminder on ${key}` }).click()
    await expect.poll(() => rows(page, 'Confetti').count()).toBe(0)
    await expect.poll(() => todayLink(page).count()).toBe(1)

    // The count is there on every page, not only on Today.
    await remind('Book DJ', Date.now() - day)
    await page.goto(new URL('/inbox', page.url()).href, { waitUntil: 'hydration' })
    await expect.poll(() => todayLink(page, 'Today, 1 due').count()).toBe(1)
  })
})
