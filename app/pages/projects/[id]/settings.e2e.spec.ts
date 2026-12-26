import { url } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { project } from '~~/server/database/schema/project'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

describe('project settings', { timeout: 60000 }, async () => {
  await setupE2e()

  test('the owner opens Settings from the rail and the command palette', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix })
    await page.goto(url(`/projects/${projectId}/backlog`), { waitUntil: 'hydration' })

    const link = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Settings' })
    await expect.poll(() => link.getAttribute('href')).toBe(`/projects/${projectId}/settings`)
    await link.click()
    await page.waitForURL(`**/projects/${projectId}/settings**`)
    await expect.poll(() => link.getAttribute('aria-current')).toBe('page')

    await expect.poll(() => page.getByRole('heading', { name: 'General' }).isVisible()).toBe(true)
    expect(await page.locator('[data-settings-name]').inputValue()).toBe('Confetti')
    expect(await page.locator('[data-settings-prefix]').inputValue()).toBe(prefix)
    expect(await page.getByText('The prefix is part of every card key, so it can\'t change.').count()).toBe(1)
    expect(await page.getByRole('link', { name: 'Labels' }).count()).toBe(1)

    await page.goto(url(`/projects/${projectId}/backlog`), { waitUntil: 'hydration' })
    await page.keyboard.press('j')
    await page.getByRole('option', { name: 'Settings' }).click()
    await page.waitForURL(`**/projects/${projectId}/settings**`)
  })

  test('the tab is kept in the URL and survives a reload', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created))
    const path = `/projects/${projectId}/settings`
    await page.goto(url(path), { waitUntil: 'hydration' })
    const general = page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'General' })
    await general.click()
    await page.waitForURL(u => u.searchParams.get('tab') === 'general')
    await reloadPage(page)
    await expect.poll(() => general.getAttribute('aria-current')).toBe('page')
    expect(new URL(page.url()).searchParams.get('tab')).toBe('general')
  })

  test('on a phone the sections are one row of chips with the selected one in view', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(url(`/projects/${projectId}/settings?tab=agents`), { waitUntil: 'hydration' })
    const links = page.getByRole('navigation', { name: 'Settings' }).getByRole('link')
    const tops = await links.evaluateAll(all => all.map(link => link.getBoundingClientRect().top))
    // Eight of Confetti's own and the test connector.
    expect(tops.length).toBe(9)
    expect(new Set(tops).size).toBe(1)
    const selected = links.and(page.locator('[aria-current=page]'))
    await expect.poll(() => selected.evaluate(link => link.getBoundingClientRect().right <= window.innerWidth)).toBe(true)
    expect(await selected.innerText()).toBe('Agents')
  })

  test('someone else gets the 404 page', async () => {
    const { page } = await seedCardPage(created => (rows = created))
    let other: CreatedRows = {}
    const otherPage = await seedCardPage(next => (other = next))
    try {
      await page.goto(url(`/projects/${otherPage.projectId}/settings`), { waitUntil: 'hydration' })
      await expect.poll(() => page.getByText('404', { exact: true }).isVisible()).toBe(true)
      expect(await page.locator('[data-settings-name]').count()).toBe(0)
    } finally {
      await otherPage.page.close()
      await database.delete(project).where(eq(project.id, otherPage.projectId))
      await database.delete(user).where(eq(user.email, other.email!))
    }
  })
})
