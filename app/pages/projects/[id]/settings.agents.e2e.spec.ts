import { url } from '@nuxt/test-utils/e2e'
import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { personalAccessToken } from '~~/server/database/schema/personal-access-token'
import { user } from '~~/server/database/schema/auth'
import { projectAgent } from '~~/server/database/schema/project-agent'
import { projectMember } from '~~/server/database/schema/project-member'
import { addAgent } from '~~/server/services/projects/agents'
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

async function seed(role: ProjectMemberRole = 'owner') {
  const seeded = await seedCardPage(created => (rows = created))
  await database.update(projectMember).set({ role })
    .where(and(eq(projectMember.projectId, seeded.projectId), eq(projectMember.userId, rows.userId!)))
  await seeded.page.setViewportSize({ width: 1280, height: 900 })
  await seeded.page.goto(url(`/projects/${seeded.projectId}/settings?tab=agents`), { waitUntil: 'hydration' })
  return seeded
}

const agentsOf = (projectId: string) => database.select().from(projectAgent).where(eq(projectAgent.projectId, projectId))
const statusWith = async (secret: string, projectId: string) =>
  (await fetch(url(`/api/v1/projects/${projectId}/cards`), { headers: { authorization: `Bearer ${secret}` } })).status

describe('agents', { timeout: 90000 }, async () => {
  await setupE2e()

  test('a new project has no agents, and an Owner adds one whose token is shown once', async () => {
    const { page, projectId } = await seed()
    await expect.poll(() => page.locator('[data-agent-empty]').isVisible()).toBe(true)

    await page.locator('[data-agent-new]').first().click()
    await page.locator('[data-agent-name]').fill('Claude')
    await page.getByRole('radio', { name: /Viewer/ }).click()
    expect(await page.locator('[data-agent-expiry]').textContent()).toContain('365 days')
    await page.locator('[data-agent-expiry]').click()
    await page.getByRole('option', { name: '30 days' }).click()
    await page.locator('[data-agent-create-submit]').click()

    const secret = page.locator('[data-agent-secret]')
    await expect.poll(() => secret.isVisible()).toBe(true)
    const token = await secret.inputValue()
    expect(token).not.toBe('')
    expect(await statusWith(token, projectId)).toBe(200)
    expect(await page.locator('[data-mcp-code]').textContent()).toContain(`Bearer ${token}`)
    // A new tab, so the token stays on screen.
    const reference = page.getByRole('dialog').getByRole('link', { name: 'API reference' })
    expect(await reference.getAttribute('href')).toBe('/docs/api')
    expect(await reference.getAttribute('target')).toBe('_blank')
    await page.locator('[data-agent-saved]').click()
    await expect.poll(() => page.locator('[data-agent-secret]').count()).toBe(0)
    expect(await page.locator('[data-mcp-setup]').count()).toBe(0)

    const row = page.locator('[data-agent-row="Claude"]')
    await expect.poll(() => row.isVisible()).toBe(true)
    expect(await row.locator('[data-agent-badge]').count()).toBe(1)
    expect(await row.textContent()).toContain('token expires')
    const [stored] = await agentsOf(projectId)
    const [member] = await database.select().from(projectMember).where(eq(projectMember.userId, stored!.userId))
    expect(member).toMatchObject({ projectId, role: 'viewer' })
    const [stored30] = await database.select({ expiresAt: personalAccessToken.expiresAt }).from(personalAccessToken).where(eq(personalAccessToken.ownerId, stored!.userId))
    expect(Math.round((stored30!.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(30)

    // The token is not shown again after a reload.
    await reloadPage(page)
    expect(await page.locator('[data-agent-secret]').count()).toBe(0)
  })

  test('the N key opens the add dialog', async () => {
    const { page } = await seed()
    await expect.poll(() => page.locator('[data-agent-empty]').isVisible()).toBe(true)
    await page.keyboard.press('n')
    await expect.poll(() => page.locator('[data-agent-create-submit]').isVisible()).toBe(true)
  })

  test('regenerating replaces the token, and removing ends access at once', async () => {
    const { page, projectId } = await seed()
    const added = (await addAgent(database, rows.userId!, projectId, { name: 'Claude', role: 'member' }))!
    await reloadPage(page)
    const row = page.locator('[data-agent-row="Claude"]')

    await row.locator('[data-agent-regenerate]').click()
    await page.locator('[data-agent-regenerate-confirm]').click()
    const secret = page.locator('[data-agent-secret]')
    await expect.poll(() => secret.isVisible()).toBe(true)
    const fresh = await secret.inputValue()
    expect(fresh).not.toBe(added.secret)
    expect(await page.locator('[data-mcp-code]').textContent()).toContain(`Bearer ${fresh}`)
    expect(await statusWith(added.secret, projectId)).toBe(401)
    expect(await statusWith(fresh, projectId)).toBe(200)
    await page.locator('[data-agent-saved]').click()

    await row.locator('[data-agent-remove]').click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    expect(await statusWith(fresh, projectId)).toBe(200)

    await row.locator('[data-agent-remove]').click()
    await page.locator('[data-agent-remove-confirm]').click()
    await expect.poll(() => row.count()).toBe(0)
    expect(await statusWith(fresh, projectId)).toBe(401)
    // The user stays, so history keeps the name.
    const [kept] = await database.select({ name: user.name }).from(user).where(eq(user.id, added.agent.userId))
    expect(kept!.name).toBe('Claude')
  })

  test('a Member has no Agents tab, and the API refuses them', async () => {
    const { page, projectId } = await seed('member')
    await expect.poll(() => page.locator('[data-agent-empty], [data-agent-list]').count()).toBe(0)
    expect(await page.getByRole('link', { name: 'Agents' }).count()).toBe(0)
    const status = await page.evaluate(async id => (await fetch(`/api/v1/projects/${id}/agents`)).status, projectId)
    expect(status).toBe(403)
  })
})
