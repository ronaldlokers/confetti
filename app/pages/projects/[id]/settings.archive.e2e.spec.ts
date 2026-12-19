import { setupE2e, themeColor } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { project } from '~~/server/database/schema/project'
import { section } from '~~/server/database/schema/section'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

const archivedAt = async (projectId: string) =>
  (await database.select({ at: project.archivedAt }).from(project).where(eq(project.id, projectId)))[0]!.at

describe('archiving a project', { timeout: 120_000 }, async () => {
  await setupE2e()

  test('the owner archives it behind a dialog naming it; it turns read-only with a banner, leaves the lists, and Restore brings it back', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix })
    await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Keep me', backlogSection: 'ready' })
    await page.goto(new URL(`/projects/${projectId}/settings`, page.url()).href, { waitUntil: 'hydration' })

    const archive = page.locator('[data-project-archive-open]')
    const background = () => archive.evaluate(button => getComputedStyle(button).backgroundColor)
    await archive.hover()
    expect(await archive.evaluate(button => getComputedStyle(button).cursor)).toBe('pointer')
    await expect.poll(background).toBe(await themeColor(page, '--cf-tint'))
    await archive.click()
    await page.getByRole('dialog').getByText('Archive Confetti?').waitFor()
    expect(await archivedAt(projectId)).toBeNull()
    await page.locator('[data-confirm-project-archive]').click()

    await page.locator('[data-project-archived]').waitFor()
    await waitForIdle(page)
    expect(await archivedAt(projectId)).not.toBeNull()
    expect(await page.locator('[data-project-archive]').count()).toBe(0)
    expect(await page.locator('[data-settings-name]').isDisabled()).toBe(true)

    // Read-only on the board and backlog, and a write by API is refused.
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    await page.locator('[data-project-archived]').waitFor()
    expect(await page.locator('[data-new-issue]').count()).toBe(0)
    const refused = await page.evaluate(async id => (await fetch(`/api/v1/projects/${id}/sections`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Nope' })
    })).status, projectId)
    expect(refused).toBe(409)

    // The home hides it until "Show archived".
    await page.goto(new URL('/', page.url()).href, { waitUntil: 'hydration' })
    expect(await page.locator(`[data-project="${prefix}"]`).count()).toBe(0)
    await page.locator('[data-show-archived]').click()
    const archivedRow = page.locator(`[data-archived-projects] [data-project="${prefix}"]`)
    await archivedRow.waitFor()
    await archivedRow.locator('[data-restore-project]').click()
    await archivedRow.waitFor({ state: 'detached' })
    await page.locator(`[data-project="${prefix}"]`).waitFor()
    expect(await archivedAt(projectId)).toBeNull()
    expect(await page.locator('[data-show-archived]').count()).toBe(0)

    await reloadPage(page)
    expect(await page.locator(`[data-project="${prefix}"]`).count()).toBe(1)
  })

  test('a running sprint blocks archiving, with the reason, until it is completed', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix: uniquePrefix() })
    await database.update(project).set({ mode: 'sprints' }).where(eq(project.id, projectId))
    await database.insert(section).values({ projectId, key: 'sprint-12', name: 'Sprint 12', position: 9, type: 'sprint', sprintState: 'active' })
    await page.goto(new URL(`/projects/${projectId}/settings`, page.url()).href, { waitUntil: 'hydration' })

    await page.getByText('Complete Sprint 12 before you archive this project.').waitFor()
    const archive = page.locator('[data-project-archive-open]')
    expect(await archive.isDisabled()).toBe(true)
    expect(await archive.evaluate(button => getComputedStyle(button).cursor)).toBe('not-allowed')
    expect(await archivedAt(projectId)).toBeNull()
  })

  test('Undo in the archive toast restores the project', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix: uniquePrefix() })
    await page.goto(new URL(`/projects/${projectId}/settings`, page.url()).href, { waitUntil: 'hydration' })

    await page.locator('[data-project-archive-open]').click()
    await page.locator('[data-confirm-project-archive]').click()
    await page.locator('[data-project-archived]').waitFor()
    expect(await archivedAt(projectId)).not.toBeNull()

    const undo = page.getByRole('button', { name: 'Undo' })
    await expect.poll(() => undo.count()).toBe(1)
    await undo.click()
    await expect.poll(() => archivedAt(projectId)).toBeNull()
    await page.locator('[data-project-archived]').waitFor({ state: 'detached' })
  })
})
