import { url } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { project } from '~~/server/database/schema/project'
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

// 23:30 on Dec 10 in Los Angeles (UTC-8) is already Dec 11 in UTC.
const lateEvening = new Date('2020-12-11T07:30:00Z')
const zone = 'America/Los_Angeles'

async function seed() {
  const { page, projectId } = await seedCardPage(created => (rows = created), { prefix, context: { timezoneId: zone } })
  await database.update(project).set({ updatedAt: lateEvening }).where(eq(project.id, projectId))
  await database.insert(card).values({
    projectId, number: 1, rank: 1, title: 'Late card', backlogSection: 'ready', createdAt: lateEvening, updatedAt: lateEvening
  })
  const hydrationWarnings: string[] = []
  page.on('console', (message) => {
    if (message.text().includes('Hydration')) hydrationWarnings.push(message.text())
  })
  return { page, hydrationWarnings }
}

const clearZoneCookie = (page: Page) => page.context().clearCookies({ name: 'tz' })
const createdDate = (page: Page) => page.locator('time[datetime]').first().textContent()

describe('dates in the browser time zone', { timeout: 60000 }, async () => {
  await setupE2e()

  test('first visit without the cookie hydrates cleanly and ends on the local day', async () => {
    const { page, hydrationWarnings } = await seed()
    await clearZoneCookie(page)

    await page.goto(url('/'), { waitUntil: 'hydration' })
    await expect.poll(() => page.getByText('updated Dec 10, 2020').count()).toBe(1)
    expect(hydrationWarnings).toEqual([])
    await expect.poll(async () => decodeURIComponent((await page.context().cookies()).find(cookie => cookie.name === 'tz')?.value ?? '')).toBe(zone)

    await clearZoneCookie(page)
    await page.goto(url(`/cards/${prefix}-1`), { waitUntil: 'hydration' })
    await expect.poll(() => createdDate(page)).toBe('Dec 10, 2020')
    expect(hydrationWarnings).toEqual([])
  })

  test('with the cookie the server renders the local day directly', async () => {
    const { page } = await seed()
    await page.goto(url(`/cards/${prefix}-1`), { waitUntil: 'hydration' })
    await expect.poll(() => createdDate(page)).toBe('Dec 10, 2020')

    // The HTML as the server sent it, before any script runs.
    const card = await (await page.request.get(url(`/cards/${prefix}-1`))).text()
    expect(card).toMatch(/<time[^>]*>Dec 10, 2020<\/time>/)
    const home = await (await page.request.get(url('/'))).text()
    expect(home).toContain('updated Dec 10, 2020')

    // Without the cookie, or with a junk one, the server falls back to UTC.
    const without = await page.request.get(url(`/cards/${prefix}-1`), { headers: { cookie: (await page.context().cookies()).filter(c => c.name !== 'tz').map(c => `${c.name}=${c.value}`).join('; ') } })
    expect(await without.text()).toMatch(/<time[^>]*>Dec 11, 2020<\/time>/)
    const junk = await page.request.get(url(`/cards/${prefix}-1`), { headers: { cookie: `${(await page.context().cookies()).filter(c => c.name !== 'tz').map(c => `${c.name}=${c.value}`).join('; ')}; tz=%3Cscript%3E` } })
    expect(junk.status()).toBe(200)
    expect(await junk.text()).toMatch(/<time[^>]*>Dec 11, 2020<\/time>/)
  })
})
