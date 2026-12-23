import { url } from '@nuxt/test-utils/e2e'
import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { projectInvite } from '~~/server/database/schema/project-invite'
import { projectMember } from '~~/server/database/schema/project-member'
import { createInvite } from '~~/server/services/projects/invites'
import type { ProjectMemberRole } from '~~/shared/constants/project'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage } from '~~/test/helpers/page'

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

const DAY = 86_400_000

async function seed(role: ProjectMemberRole = 'owner') {
  const seeded = await seedCardPage(created => (rows = created))
  await database.update(projectMember).set({ role })
    .where(and(eq(projectMember.projectId, seeded.projectId), eq(projectMember.userId, rows.userId!)))
  await seeded.page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await seeded.page.setViewportSize({ width: 1280, height: 900 })
  await seeded.page.goto(url(`/projects/${seeded.projectId}/settings?tab=invites`), { waitUntil: 'hydration' })
  return seeded
}

const invitesOf = (projectId: string) => database.select().from(projectInvite).where(eq(projectInvite.projectId, projectId))

describe('invite links', { timeout: 90000 }, async () => {
  await setupE2e()

  test('a new project has no links, and an Owner creates one that is single use and lasts seven days by default', async () => {
    const { page, projectId } = await seed()
    await expect.poll(() => page.locator('[data-invite-empty]').isVisible()).toBe(true)

    await page.locator('[data-invite-new]').click()
    expect(await page.locator('[data-invite-single]').isChecked()).toBe(true)
    expect(await page.locator('[data-invite-expiry]').textContent()).toContain('7 days')
    await page.locator('[data-invite-submit]').click()

    const link = page.locator('[data-invite-link]')
    await expect.poll(() => link.isVisible()).toBe(true)
    const shown = await link.inputValue()
    expect(shown).toMatch(/\/join\/[A-Za-z0-9_-]{43}$/)
    await page.locator('[data-invite-ready-copy]').click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(shown)
    await page.locator('[data-invite-done]').click()

    const [stored] = await invitesOf(projectId)
    expect(stored).toMatchObject({ role: 'member', maxUses: 1, uses: 0, revokedAt: null })
    expect(stored!.expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * DAY)
    expect(stored!.expiresAt.getTime() - Date.now()).toBeLessThan(7.1 * DAY)

    const row = page.locator(`[data-invite-row="${stored!.hint}"]`)
    await expect.poll(() => row.isVisible()).toBe(true)
    expect(await row.textContent()).toContain('0 of 1')
    expect(await row.textContent()).toContain('Active')
    expect(await row.textContent()).not.toContain(shown.split('/join/')[1])

    // The link can be copied again from the list while it works.
    await page.evaluate(() => navigator.clipboard.writeText('x'))
    await row.locator('[data-invite-copy]').click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(shown)
  })

  test('a link for several people takes a count, a role and an expiry', async () => {
    const { page, projectId } = await seed()
    await page.locator('[data-invite-new]').click()
    await page.getByRole('radio', { name: /Viewer/ }).click()
    await page.locator('[data-invite-expiry]').click()
    await page.getByRole('option', { name: '30 days' }).click()
    await page.locator('[data-invite-several]').click()

    await page.locator('[data-invite-max-uses]').fill('1')
    await expect.poll(() => page.locator('[data-invite-uses-error]').isVisible()).toBe(true)
    await expect.poll(() => page.locator('[data-invite-submit]').isDisabled()).toBe(true)
    await page.locator('[data-invite-max-uses]').fill('3')
    await page.locator('[data-invite-submit]').click()
    await expect.poll(() => page.locator('[data-invite-link]').isVisible()).toBe(true)

    const [stored] = await invitesOf(projectId)
    expect(stored).toMatchObject({ role: 'viewer', maxUses: 3 })
    expect(stored!.expiresAt.getTime() - Date.now()).toBeGreaterThan(29.9 * DAY)
    await page.locator('[data-invite-done]').click()
    const row = page.locator(`[data-invite-row="${stored!.hint}"]`)
    expect(await row.textContent()).toContain('0 of 3')
    expect(await row.textContent()).toContain('Viewer')
  })

  test('the N key opens the create dialog', async () => {
    const { page } = await seed()
    await expect.poll(() => page.locator('[data-invite-empty]').isVisible()).toBe(true)
    await page.keyboard.press('n')
    await expect.poll(() => page.locator('[data-invite-submit]').isVisible()).toBe(true)
  })

  test('revoking asks first and stops the link, which then stays listed as revoked', async () => {
    const { page, projectId } = await seed()
    const created = (await createInvite(database, rows.userId!, projectId, { role: 'member', expiresInDays: 7, maxUses: 1 }))!
    await reloadPage(page)
    const row = page.locator(`[data-invite-row="${created.hint}"]`)

    await row.locator('[data-invite-revoke]').click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => page.locator('[data-invite-confirm]').count()).toBe(0)
    expect((await invitesOf(projectId))[0]!.revokedAt).toBeNull()

    await row.locator('[data-invite-revoke]').click()
    await page.locator('[data-invite-confirm]').click()
    await expect.poll(() => row.getAttribute('data-invite-status')).toBe('revoked')
    expect(await row.locator('[data-invite-copy], [data-invite-revoke]').count()).toBe(0)
    expect((await invitesOf(projectId))[0]!.revokedAt).not.toBeNull()
  })

  test('used up and expired links are listed without actions', async () => {
    const { page, projectId } = await seed()
    const used = (await createInvite(database, rows.userId!, projectId, { role: 'member', expiresInDays: 7, maxUses: 1 }))!
    const expired = (await createInvite(database, rows.userId!, projectId, { role: 'viewer', expiresInDays: 1, maxUses: 2 }))!
    await database.update(projectInvite).set({ uses: 1, lastUsedAt: new Date() }).where(eq(projectInvite.id, used.id))
    await database.update(projectInvite).set({ expiresAt: new Date(Date.now() - DAY) }).where(eq(projectInvite.id, expired.id))
    await reloadPage(page)

    const usedRow = page.locator(`[data-invite-row="${used.hint}"]`)
    const expiredRow = page.locator(`[data-invite-row="${expired.hint}"]`)
    await expect.poll(() => usedRow.getAttribute('data-invite-status')).toBe('used')
    expect(await expiredRow.getAttribute('data-invite-status')).toBe('expired')
    expect(await page.locator('[data-invite-copy], [data-invite-revoke]').count()).toBe(0)
  })

  test('a Member has no Invite links tab, and the API refuses them', async () => {
    const { page, projectId } = await seed('member')
    await expect.poll(() => page.locator('[data-invite-empty], [data-invite-list]').count()).toBe(0)
    expect(await page.getByRole('link', { name: 'Invite links' }).count()).toBe(0)
    const status = await page.evaluate(async id => (await fetch(`/api/v1/projects/${id}/invites`)).status, projectId)
    expect(status).toBe(403)
  })
})
