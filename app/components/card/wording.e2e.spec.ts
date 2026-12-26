import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { projectStatus } from '~~/server/database/schema/project-status'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { statusIdOf } from '~~/test/helpers/status'
import { waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

let rows: CreatedRows = {}
registerCleanup(() => rows)

describe('status and point wording', async () => {
  await setupE2e()

  test('names statuses as the project does and counts one point in the singular', { timeout: 60_000 }, async () => {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
    await database.update(projectStatus).set({ name: 'Being Built' })
      .where(and(eq(projectStatus.projectId, projectId), eq(projectStatus.category, 'in_progress')))
    await database.insert(projectStatus).values({ projectId, name: 'In Review', category: 'in_progress', position: 10 })
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Small', backlogSection: 'ready', statusId: await statusIdOf(database, projectId, 'in_progress') }
    ])
    const visit = (path: string) => page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
    await visit(`/cards/${prefix}-1`)
    await page.getByRole('button', { name: 'Add estimate' }).click()
    const points = page.getByRole('spinbutton', { name: 'Estimate in points', exact: true })
    await points.fill('1')
    await expect.poll(() => page.getByText('pt', { exact: true }).isVisible()).toBe(true)
    await expect.poll(() => points.isEnabled()).toBe(true)
    await points.press('Enter')
    await waitForIdle(page)
    await page.getByRole('button', { name: 'Estimate: 1 point', exact: true }).waitFor()
    await expect.poll(() => page.locator('[data-activity-text]', { hasText: 'set the estimate' }).innerText()).toMatch(/to 1 pt$/)

    await visit(`/projects/${projectId}/backlog`)
    const row = page.locator(`tr:has([data-card-row="${prefix}-1"])`)
    await row.getByText('1 pt', { exact: true }).waitFor()
    await page.getByText('1 pt · 0 unestimated', { exact: true }).waitFor()
    await expect.poll(() => row.locator('[data-status-label]').textContent()).toBe('Being Built')
    await row.locator('[data-status-pill]').click()
    await page.getByRole('menuitemcheckbox', { name: 'In Review', exact: true }).click()
    await expect.poll(() => row.locator('[data-status-label]').textContent()).toBe('In Review')
  })
})
