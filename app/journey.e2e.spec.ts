import { randomUUID } from 'node:crypto'

import { url } from '@nuxt/test-utils/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { openPage, reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()
let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// The V1 journey through the UI only: nothing is seeded, every step goes through what a new user sees.
describe('V1 browser journey', async () => {
  await setupE2e()

  test('registers, creates a project and a card, moves it through backlog and board, adds a task and shows the activity', { timeout: 60_000 }, async () => {
    const email = `${randomUUID()}@example.com`
    rows = { email }
    const page = await openPage('/register')
    await page.setViewportSize({ width: 1280, height: 900 })

    // Register.
    await page.getByLabel('Name').fill('Jamie Journey')
    await page.getByLabel('Email address').fill(email)
    await page.getByLabel('Password').fill('confetti-journey-password')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/')
    await waitForIdle(page)
    await expect.poll(() => page.getByRole('heading', { name: 'No projects yet' }).isVisible()).toBe(true)
    const [owner] = await database.select({ id: user.id }).from(user).where(eq(user.email, email))
    rows = { email, userId: owner!.id }

    // Create a project.
    await page.locator('[data-project-switcher]').click()
    await page.getByRole('menuitem', { name: 'New project' }).click()
    await page.getByLabel('Project name').fill('Journey')
    await page.getByLabel('Key prefix').fill(prefix)
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/projects\/[0-9a-f-]{36}\/backlog$/)
    const projectId = new URL(page.url()).pathname.split('/').at(-2)!
    rows = { email, userId: owner!.id, projectId }

    // Create a card: it lands in the Inbox.
    const key = `${prefix}-1`
    const section = (name: string) => page.locator(`[data-backlog-section="${name}"] [data-card-row]`)
      .evaluateAll(cards => cards.map(card => card.getAttribute('data-card-row')))
    await page.getByRole('button', { name: /New issue/ }).click()
    await page.getByRole('dialog').getByRole('textbox', { name: 'Title' }).fill('Plan the party')
    await page.getByRole('button', { name: 'Create card' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await expect.poll(() => section('inbox')).toEqual([key])

    // Move it from the Inbox up to Ready with the keyboard.
    const hint = page.locator('[data-keyboard-hint] strong')
    await page.getByRole('button', { name: `Reorder ${key}` }).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => hint.textContent({ timeout: 500 }).catch(() => null)).toBe(`Moving ${key} in Ready, position 1 of 1.`)
    await page.keyboard.press('Enter')
    await expect.poll(() => hint.textContent({ timeout: 500 }).catch(() => null)).toBe(`${key} moved to Ready, position 1 of 1.`)
    await reloadPage(page)
    await expect.poll(() => section('ready')).toEqual([key])

    // The board shows Ready: move the card from To Do to In Progress.
    await page.goto(url(`/projects/${projectId}/board`), { waitUntil: 'hydration' })
    const column = (status: string) => page.locator(`[data-board-column="${status}"] [data-board-card]`)
      .evaluateAll(cards => cards.map(card => card.getAttribute('data-board-card')))
    await expect.poll(() => column('todo')).toEqual([key])
    await page.locator(`[data-board-card="${key}"]`).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Space')
    await expect.poll(() => page.locator('[role="status"]').innerText()).toBe(`${key} moved to In Progress, position 1 of 1.`)
    await reloadPage(page)
    await expect.poll(() => column('in_progress')).toEqual([key])

    // Add a task on the card page.
    await page.goto(url(`/cards/${key}`), { waitUntil: 'hydration' })
    const tasks = page.locator('[data-card-tasks]')
    await tasks.getByRole('button', { name: 'Add subtask' }).click()
    await tasks.getByPlaceholder('Add a task').fill('Buy confetti')
    await tasks.getByPlaceholder('Add a task').press('Enter')
    await expect.poll(() => tasks.getByText('Buy confetti', { exact: true }).isVisible()).toBe(true)

    // The timeline tells the whole story, newest first, after a reload.
    await reloadPage(page)
    const activity = async () => (await page.locator('[data-activity-entry] [data-activity-text]').allTextContents())
      .map(text => text.replace(/\s+/g, ' ').replace(/\s*[A-Z][a-z]{2} \d+$/, '').trim())
    await expect.poll(activity).toEqual([
      `Jamie Journey added task ${prefix}-2 Buy confetti`,
      'Jamie Journey moved this issue from To Do to In Progress',
      'Jamie Journey moved this issue to Ready',
      'Jamie Journey created this issue in Inbox'
    ])
  })
})
