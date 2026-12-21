import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { statusIdOf } from '~~/test/helpers/status'
import { reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

let rows: CreatedRows = {}
registerCleanup(() => rows)

describe('issue estimates', async () => {
  await setupE2e()

  test('keeps section totals independent of visibility and persists edits', { timeout: 60_000 }, async () => {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Finished', backlogSection: 'ready', statusId: await statusIdOf(database, projectId, 'done'), estimate: 8 },
      { projectId, number: 2, rank: 2, title: 'Unknown', backlogSection: 'ready' },
      { projectId, number: 3, rank: 3, title: 'Archived', backlogSection: 'ready', estimate: 20, archivedAt: new Date() }
    ])
    const visit = (path: string) => page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
    await visit(`/projects/${projectId}/backlog`)
    await page.getByRole('button', { name: 'Add issue to Ready' }).click()
    const title = page.locator('[data-inline-create] input')
    await title.fill('Estimated work')
    const points = page.getByRole('spinbutton', { name: 'Estimate in points', exact: true })
    await page.getByRole('button', { name: 'Estimate', exact: true }).click()
    await points.fill('1.5')
    await page.getByText('Use a whole number of points, 1 or more.').waitFor()
    await points.fill('5')
    await expect.poll(() => points.isEnabled()).toBe(true)
    await points.press('Enter')
    await points.waitFor({ state: 'hidden' })
    await expect.poll(() => title.isEnabled()).toBe(true)
    await title.press('Enter')
    await waitForIdle(page)
    await page.getByRole('searchbox').fill('Estimated work')
    await expect.poll(() => page.getByText('13 pts · 1 unestimated', { exact: true }).isVisible()).toBe(true)
    await page.locator('[data-card-row]').getByText('5 pts', { exact: true }).waitFor()
    await visit(`/projects/${projectId}/board`)
    await page.getByText('5 pts', { exact: true }).waitFor()
    await visit(`/cards/${prefix}-4`)
    await page.getByRole('button', { name: 'Estimate: 5 points' }).click()
    await points.fill('3')
    await expect.poll(() => points.isEnabled()).toBe(true)
    await points.press('Enter')
    await reloadPage(page)
    await page.getByRole('button', { name: 'Estimate: 3 points' }).click()
    await page.getByRole('button', { name: 'Clear estimate' }).click()
    await reloadPage(page)
    await page.getByRole('button', { name: 'Add estimate' }).waitFor()
    await visit(`/projects/${projectId}/backlog`)
    await page.getByText('8 pts · 2 unestimated', { exact: true }).waitFor()
  })
})
