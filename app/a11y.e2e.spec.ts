import { createRequire } from 'node:module'

import { url } from '@nuxt/test-utils/e2e'
import type { AxeResults } from 'axe-core'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { seedCardPage } from '~~/test/helpers/card-page'
import { type E2ePage, openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

const axePath = createRequire(import.meta.url).resolve('axe-core')

// Axe's WCAG 2.1 A/AA and best-practice rules, as "rule: selector" lines. Colour contrast is CF-131's audit.
async function violations(page: E2ePage) {
  await page.addScriptTag({ path: axePath })
  const result = await page.evaluate(() => (window as unknown as { axe: { run: (context: Document, options: object) => Promise<AxeResults> } }).axe.run(document, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'],
    rules: { 'color-contrast': { enabled: false } }
  }))
  return result.violations.flatMap(violation => violation.nodes.map(node => `${violation.id}: ${node.target.join(' ')}`))
}

// A project with an epic, an issue in it with a task, and an issue in progress: CF-1 to CF-4.
async function seedProject() {
  const { page, projectId } = await seedCardPage(next => (rows = next), { prefix })
  const [epic] = await database.insert(card).values({
    projectId, number: 1, rank: 1, title: 'Epic one', type: 'epic', backlogSection: 'ready', status: 'todo'
  }).returning({ id: card.id })
  const [issue] = await database.insert(card).values({
    projectId, number: 2, rank: 2, title: 'Issue two', type: 'issue', epicId: epic!.id, backlogSection: 'ready', status: 'todo'
  }).returning({ id: card.id })
  await database.insert(card).values([
    { projectId, number: 3, rank: 3, title: 'Task three', type: 'task', parentCardId: issue!.id, backlogSection: 'ready', status: 'todo' },
    { projectId, number: 4, rank: 4, title: 'Issue four', type: 'issue', backlogSection: 'ready', status: 'in_progress' }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  return { page, projectId }
}

describe('accessibility', async () => {
  await setupE2e()

  test('the sign-in pages have no axe violations', async () => {
    const page = await openPage('/login')
    expect(await violations(page)).toEqual([])
    await page.goto(url('/register'), { waitUntil: 'hydration' })
    expect(await violations(page)).toEqual([])
  })

  test('every signed-in V1 page has no axe violations', { timeout: 120_000 }, async () => {
    const { page, projectId } = await seedProject()
    const found: Record<string, string[]> = {}
    for (const path of [
      '/',
      `/projects/${projectId}`,
      `/projects/${projectId}/backlog`,
      `/projects/${projectId}/board`,
      `/projects/${projectId}/epics`,
      `/projects/${projectId}/settings`,
      `/cards/${prefix}-2`,
      '/projects/new',
      '/account',
      '/account/tokens',
      '/no-such-page'
    ]) {
      await page.goto(url(path), { waitUntil: 'hydration' })
      found[path] = await violations(page)
    }
    expect(found).toEqual(Object.fromEntries(Object.keys(found).map(path => [path, []])))

    // Backlog sections sit right under the page's h1.
    await page.goto(url(`/projects/${projectId}/backlog`), { waitUntil: 'hydration' })
    expect(await page.locator('main').getByRole('heading', { level: 2, name: 'Ready', exact: true }).count()).toBeGreaterThan(0)
  })

  test('closing a modal or menu with Escape puts focus back on what opened it', { timeout: 120_000 }, async () => {
    const { page, projectId } = await seedProject()
    const triggers: [string, string][] = [
      [`/projects/${projectId}/backlog`, 'button:has-text("New issue")'],
      [`/projects/${projectId}/backlog`, 'button[aria-label="Actions for Ready"]'],
      [`/projects/${projectId}/backlog`, 'button[data-add-section]'],
      [`/projects/${projectId}/backlog`, `button[aria-label$="change the status of ${prefix}-2"]`],
      [`/projects/${projectId}/backlog`, 'button:has-text("Search or jump")'],
      [`/projects/${projectId}/backlog`, 'button:has-text("Project Owner")'],
      [`/projects/${projectId}/epics`, 'button:has-text("New epic")'],
      [`/cards/${prefix}-2`, `button[aria-label="Delete ${prefix}-2"]`],
      [`/cards/${prefix}-2`, `button[aria-label="Move ${prefix}-2"]`],
      [`/cards/${prefix}-2`, 'button[data-epic-trigger]'],
      [`/cards/${prefix}-2`, `button[aria-label$="change the backlog section of ${prefix}-2"]`],
      [`/cards/${prefix}-2`, `button[aria-label="More actions for ${prefix}-3"]`],
      ['/account/tokens', 'button:has-text("New token")']
    ]
    for (const [path, selector] of triggers) {
      if (new URL(page.url()).pathname !== path) await page.goto(url(path), { waitUntil: 'hydration' })
      const trigger = page.locator(selector)
      const focused = () => trigger.evaluate(el => el === document.activeElement)
      await expect.poll(() => trigger.isEnabled(), { message: selector }).toBe(true)
      await trigger.focus()
      await page.keyboard.press('Enter')
      // Focus moves into the modal or menu once it is open.
      await expect.poll(focused, { message: `${selector} opens` }).toBe(false)
      await page.keyboard.press('Escape')
      await expect.poll(focused, { message: `${selector} gets focus back` }).toBe(true)
    }
  })
})
