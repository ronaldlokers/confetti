import { url } from '@nuxt/test-utils/e2e'
import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { project } from '~~/server/database/schema/project'
import { projectMember } from '~~/server/database/schema/project-member'
import type { ProjectMemberRole } from '~~/shared/constants/project'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage } from '~~/test/helpers/page'

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// The signed-in person owns the seeded project; this changes their role in it, as an Owner would.
async function setRole(projectId: string, role: ProjectMemberRole) {
  await database.update(projectMember).set({ role })
    .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, rows.userId!)))
}

async function seed(role: ProjectMemberRole) {
  const seeded = await seedCardPage(created => (rows = created))
  await database.insert(card).values({ projectId: seeded.projectId, number: 1, rank: 1, title: 'Ready one', backlogSection: 'ready' })
  await setRole(seeded.projectId, role)
  await seeded.page.setViewportSize({ width: 1280, height: 900 })
  return seeded
}

describe('project roles in the UI', { timeout: 60000 }, async () => {
  await setupE2e()

  test('a Viewer sees the project with its role and nothing that changes it', async () => {
    const { page, projectId } = await seed('viewer')
    await page.goto(url(`/projects/${projectId}/backlog`), { waitUntil: 'hydration' })

    await expect.poll(() => page.getByText('Ready one').isVisible()).toBe(true)
    expect(await page.locator('[data-project-role]').textContent()).toBe('Viewer')
    expect(await page.locator('[data-new-issue]').count()).toBe(0)
    expect(await page.locator('[data-section-actions]').count()).toBe(0)
    expect(await page.locator('[data-card-row][draggable="true"]').count()).toBe(0)
    expect(await page.getByRole('button', { name: /change the status of/ }).first().isDisabled()).toBe(true)

    // Settings only has the members, as a list to read.
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Settings' }).click()
    await page.waitForURL(`**/projects/${projectId}/settings`)
    await expect.poll(() => page.locator('[data-member-list]').isVisible()).toBe(true)
    expect(await page.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('link').allInnerTexts()).toEqual(['Members', 'Fixture'])
    expect(await page.locator('[data-member-add]').count()).toBe(0)

    const [{ prefix }] = await database.select({ prefix: project.prefix }).from(project).where(eq(project.id, projectId)) as [{ prefix: string }]
    await page.goto(url(`/cards/${prefix}-1?timeline=comments`), { waitUntil: 'hydration' })
    await expect.poll(() => page.locator('[data-viewer-note]').isVisible()).toBe(true)
    expect(await page.locator('[data-comment-composer]').count()).toBe(0)
    expect(await page.locator('[data-viewer-tag]').textContent()).toContain('Viewer')
    expect(await page.locator('[data-viewer-details]').textContent()).toContain('You’re a viewer, so these details are read-only.')
    // Only the navigation, Watch and the timeline view switch stay usable: every control that changes the card is disabled.
    const usable = page.locator('main, [data-page-actions]').locator('button:enabled, input:enabled, textarea, [contenteditable=true], [draggable=true]')
    await expect.poll(() => usable.allInnerTexts()).toEqual(['Watch', 'Mixed', 'Comments', 'Activity'])

    await page.goto(url('/'), { waitUntil: 'hydration' })
    await expect.poll(() => page.locator('[data-project-role]').textContent()).toBe('Viewer')
  })

  test('a Member manages labels and sees the members but not the settings only an Owner can change', async () => {
    const { page, projectId } = await seed('member')
    await page.goto(url(`/projects/${projectId}/settings`), { waitUntil: 'hydration' })

    await expect.poll(() => page.getByRole('link', { name: 'Labels' }).isVisible()).toBe(true)
    const tabs = page.getByRole('navigation', { name: 'Settings', exact: true })
    expect(await tabs.getByRole('link').allInnerTexts()).toEqual(['Labels', 'Members', 'Fixture'])
    expect(await page.locator('[data-project-role]').textContent()).toBe('Member')

    await page.goto(url(`/projects/${projectId}/backlog`), { waitUntil: 'hydration' })
    await expect.poll(() => page.locator('[data-new-issue]').isVisible()).toBe(true)
  })

  test('an Owner sees every setting and no role badge', async () => {
    const { page, projectId } = await seed('owner')
    await page.goto(url(`/projects/${projectId}/settings`), { waitUntil: 'hydration' })

    await expect.poll(() => page.getByRole('link', { name: 'Statuses' }).isVisible()).toBe(true)
    expect(await page.locator('[data-project-role]').count()).toBe(0)
  })

  test('an action refused after the role changed says so and the page follows the new role', async () => {
    const { page, projectId } = await seed('owner')
    await page.goto(url(`/projects/${projectId}/backlog`), { waitUntil: 'hydration' })
    await expect.poll(() => page.locator('[data-new-issue]').isVisible()).toBe(true)

    await setRole(projectId, 'viewer')
    await page.getByRole('button', { name: /change the status of/ }).first().click()
    await page.getByRole('menuitemcheckbox', { name: 'In Progress' }).click()

    await expect.poll(() => page.getByText('Your role does not allow this', { exact: true }).isVisible()).toBe(true)
    await expect.poll(() => page.locator('[data-new-issue]').count()).toBe(0)
    await reloadPage(page)
    expect(await page.locator('[data-project-role]').textContent()).toBe('Viewer')
  })
})
