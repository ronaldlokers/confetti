import { url, waitForHydration } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import type { Page } from 'playwright-core'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { createToken } from '~~/server/services/tokens/personal-access-tokens'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

async function open(page: Page, path: string) {
  await page.goto(url(path))
  await waitForHydration(page, path.split('?')[0]!, 'hydration')
}

const stored = async (projectId: string) => (await database.select().from(project).where(eq(project.id, projectId)))[0]!
const renamedEvents = async (projectId: string) =>
  (await database.select({ type: domainEvent.type, payload: domainEvent.payload }).from(domainEvent).where(eq(domainEvent.projectId, projectId)))
    .filter(item => item.type === 'project.renamed')
const sidebarLink = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByText(name, { exact: true })

describe('renaming a project', { timeout: 90_000 }, async () => {
  await setupE2e()

  test('the owner renames it by keyboard and every surface shows the new name without a reload', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix: 'RN' })
    await page.setViewportSize({ width: 1280, height: 900 })
    await open(page, `/projects/${projectId}/settings`)

    const name = page.locator('[data-settings-name]')
    const save = page.locator('[data-settings-name-save]')
    expect(await name.inputValue()).toBe('Confetti')
    expect(await save.isDisabled()).toBe(true)
    // The prefix stays read-only, with its reason.
    expect(await page.locator('[data-settings-prefix]').getAttribute('readonly')).not.toBeNull()
    expect(await page.getByText('The prefix is part of every card key, so it can\'t change.').count()).toBe(1)

    await name.focus()
    await name.fill('Sprinkles')
    expect(await save.isDisabled()).toBe(false)
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByText('The project name is saved.', { exact: true }).isVisible()).toBe(true)

    expect(await stored(projectId)).toMatchObject({ name: 'Sprinkles', prefix: 'RN' })
    expect(await renamedEvents(projectId)).toEqual([{ type: 'project.renamed', payload: { name: 'Sprinkles', previousName: 'Confetti' } }])
    expect(await save.isDisabled()).toBe(true)

    // No reload: the layout's list, the breadcrumb and the command palette follow in place.
    await page.evaluate(() => {
      (window as unknown as { __kept: boolean }).__kept = true
    })
    await expect.poll(() => sidebarLink(page, 'Sprinkles').count()).toBe(1)
    expect(await sidebarLink(page, 'Confetti').count()).toBe(0)
    expect(await page.getByRole('navigation', { name: 'Breadcrumb' }).getByText('Sprinkles').count()).toBeGreaterThan(0)
    await page.getByRole('heading', { name: 'General' }).click()
    await page.keyboard.press('j')
    await page.getByRole('option', { name: /Sprinkles/ }).first().waitFor()
    expect(await page.getByRole('option', { name: /Confetti/ }).count()).toBe(0)
    await page.keyboard.press('Escape')

    // Projects home, reached client-side.
    await page.locator('a[href="/"]').first().click()
    await page.waitForURL(u => u.pathname === '/')
    await expect.poll(() => page.locator('[data-project="RN"]').innerText()).toContain('Sprinkles')
    expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true)

    // The overview timeline says who renamed it.
    await open(page, `/projects/${projectId}`)
    await expect.poll(() => page.locator('[data-project-timeline]').innerText().then(text => text.replace(/\s+/g, ' '))).toContain('renamed the project Confetti to Sprinkles')
  })

  test('an invalid name shows its message and saves nothing', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix: 'RV' })
    await open(page, `/projects/${projectId}/settings`)
    const name = page.locator('[data-settings-name]')

    await name.fill('   ')
    await name.press('Enter')
    await expect.poll(() => page.locator('[data-settings-name-error]').innerText()).toBe('Enter a name.')
    expect(await name.getAttribute('aria-invalid')).toBe('true')

    await name.fill('C'.repeat(101))
    await name.press('Enter')
    await expect.poll(() => page.locator('[data-settings-name-error]').innerText()).toBe('Use at most 100 characters.')

    expect((await stored(projectId)).name).toBe('Confetti')
    expect(await renamedEvents(projectId)).toEqual([])
    expect(await page.getByText('The project name is saved.').count()).toBe(0)
  })

  test('the API renames for the owner only, never changes the prefix, and honours token scope', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix: 'RA' })
    let other: CreatedRows = {}
    const otherPage = await seedCardPage(next => (other = next), { prefix: 'RB' })
    await open(page, `/projects/${projectId}/settings`)
    const endpoint = new URL(`/api/v1/projects/${projectId}`, page.url()).href
    const patch = (client: Page, body: object, headers?: Record<string, string>) =>
      client.request.patch(endpoint, { data: body, headers })

    try {
      const response = await patch(page, { name: ' Party ' })
      expect(response.status()).toBe(200)
      expect(await response.json()).toMatchObject({ id: projectId, name: 'Party', prefix: 'RA', mode: 'kanban' })

      // Invalid names are 400 with the shared error shape; a prefix in the body is refused and changes nothing.
      for (const body of [{}, { name: '' }, { name: '   ' }, { name: 'C'.repeat(101) }, { name: 'Party', prefix: 'ZZ' }]) {
        const invalid = await patch(page, body)
        expect([invalid.status(), (await invalid.json()).error.code]).toEqual([400, 'validation'])
      }
      expect(await stored(projectId)).toMatchObject({ name: 'Party', prefix: 'RA' })

      // Someone else gets 404 and nothing changes; so does an id that is not a uuid.
      expect((await patch(otherPage.page, { name: 'Stolen' })).status()).toBe(404)
      expect((await page.request.patch(new URL('/api/v1/projects/nope', page.url()).href, { data: { name: 'X' } })).status()).toBe(404)
      expect((await stored(projectId)).name).toBe('Party')
      expect(await renamedEvents(projectId)).toHaveLength(1)

      // A project token needs write scope on this project, like the other project write endpoints.
      const [owner] = await database.select({ id: user.id }).from(user).where(eq(user.email, rows.email!))
      const issue = async (read: boolean, write: boolean) => (await createToken(database, owner!.id, {
        name: 'Rename', expiresAt: new Date(Date.now() + 60_000), projects: [{ projectId, read, write }]
      }))!.secret
      expect((await patch(page, { name: 'Denied' }, { authorization: `Bearer ${await issue(true, false)}` })).status()).toBe(403)
      expect((await stored(projectId)).name).toBe('Party')
      expect((await patch(page, { name: 'Token' }, { authorization: `Bearer ${await issue(false, true)}` })).status()).toBe(200)
      expect(await stored(projectId)).toMatchObject({ name: 'Token', prefix: 'RA' })
    } finally {
      await otherPage.page.close()
      await database.delete(project).where(eq(project.id, otherPage.projectId))
      await database.delete(user).where(eq(user.email, other.email!))
    }
  })
})
