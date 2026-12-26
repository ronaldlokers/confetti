import { randomUUID } from 'node:crypto'

import { url } from '@nuxt/test-utils/e2e'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { projectMember } from '~~/server/database/schema/project-member'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { statusIdOf } from '~~/test/helpers/status'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

let visitorEmail: string | undefined
afterEach(async () => {
  if (visitorEmail) await database.delete(user).where(eq(user.email, visitorEmail))
  visitorEmail = undefined
})

describe('a person invited as Viewer', { timeout: 120000 }, async () => {
  await setupE2e()

  test('joins through the link an Owner made and finds no way to change anything', async () => {
    const { page: ownerPage, projectId } = await seedCardPage(created => (rows = created), { prefix })
    await database.insert(card).values({
      projectId, number: 1, rank: 1, title: 'Ready one', backlogSection: 'ready', statusId: await statusIdOf(database, projectId, 'todo')
    })

    // The Owner creates a link for one Viewer, in the settings.
    await ownerPage.goto(url(`/projects/${projectId}/settings?tab=invites`), { waitUntil: 'hydration' })
    await ownerPage.locator('[data-invite-new]').click()
    await ownerPage.getByRole('radio', { name: /Viewer/ }).click()
    await ownerPage.locator('[data-invite-submit]').click()
    const link = ownerPage.locator('[data-invite-link]')
    await expect.poll(() => link.isVisible()).toBe(true)
    const path = new URL(await link.inputValue()).pathname

    // A second person registers through it and joins.
    const page = await openPage()
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(url(path), { waitUntil: 'hydration' })
    await page.getByRole('link', { name: 'Create an account to join' }).click()
    await page.waitForURL(address => address.pathname === '/register')
    visitorEmail = `${randomUUID()}@example.com`
    await page.getByLabel('Name').fill('Sanne Visser')
    await page.getByLabel('Email address').fill(visitorEmail)
    await page.getByLabel('Password').fill('confetti-test-password')
    await page.getByRole('button', { name: 'Create account' }).click()
    await page.waitForURL(`**${path}`)
    await page.getByRole('button', { name: /^Join / }).click()
    await page.waitForURL(`**/projects/${projectId}`)
    const [visitor] = await database.select({ id: user.id }).from(user).where(eq(user.email, visitorEmail))
    expect((await database.select().from(projectMember).where(eq(projectMember.userId, visitor!.id)))[0]).toMatchObject({ projectId, role: 'viewer' })

    // Backlog: the card is readable, nothing creates, drags or changes it.
    await page.goto(url(`/projects/${projectId}/backlog`), { waitUntil: 'hydration' })
    await expect.poll(() => page.getByText('Ready one').isVisible()).toBe(true)
    expect(await page.locator('[data-project-role]').textContent()).toBe('Viewer')
    expect(await page.locator('[data-new-issue]').count()).toBe(0)
    expect(await page.locator('[data-section-actions]').count()).toBe(0)
    expect(await page.locator('[data-card-row][draggable="true"]').count()).toBe(0)
    expect(await page.getByRole('button', { name: /change the status of/ }).first().isDisabled()).toBe(true)

    // Board: the card is there but cannot be moved.
    await page.goto(url(`/projects/${projectId}/board`), { waitUntil: 'hydration' })
    await expect.poll(() => page.locator(`[data-board-card="${prefix}-1"]`).isVisible()).toBe(true)
    expect(await page.locator('[data-board-card][draggable="true"]').count()).toBe(0)
    expect(await page.locator('[data-new-issue]').count()).toBe(0)

    // Card page: only navigation, Watch and the timeline view switch stay usable.
    await page.goto(url(`/cards/${prefix}-1?timeline=comments`), { waitUntil: 'hydration' })
    await expect.poll(() => page.locator('[data-viewer-note]').isVisible()).toBe(true)
    expect(await page.locator('[data-comment-composer]').count()).toBe(0)
    const usable = page.locator('main, [data-page-actions]').locator('button:enabled, input:enabled, textarea, [contenteditable=true], [draggable=true]')
    await expect.poll(() => usable.allInnerTexts()).toEqual(['Watch', 'Mixed', 'Comments', 'Activity'])

    // Settings: only the member list, to read.
    await page.goto(url(`/projects/${projectId}/settings`), { waitUntil: 'hydration' })
    await expect.poll(() => page.locator('[data-member-list]').isVisible()).toBe(true)
    expect(await page.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('link').allInnerTexts()).toEqual(['Members', 'Fixture'])
    expect(await page.locator('[data-member-add]').count()).toBe(0)
  })
})
