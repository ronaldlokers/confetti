import { url } from '@nuxt/test-utils/e2e'
import { eq, inArray } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { projectMember } from '~~/server/database/schema/project-member'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { seedCardPage } from '~~/test/helpers/card-page'
import { openPage, reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

let extraUsers: string[] = []
afterEach(async () => {
  if (extraUsers.length) await database.delete(user).where(inArray(user.id, extraUsers))
  extraUsers = []
})

describe('watching a card', { timeout: 120000 }, async () => {
  await setupE2e()

  test('follows comments and assignments, and a click stops or starts it, on the page and in the panel', async () => {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix })
    // Inserted without its created event, so the owner is not the author.
    await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Watch me', backlogSection: 'ready' })
    const button = page.locator('[data-card-watch]')
    const watchers = async () => (await page.locator('[data-card-watcher]').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim())
    const pressed = () => button.getAttribute('aria-pressed')

    await page.goto(url(`/cards/${prefix}-1`), { waitUntil: 'hydration' })
    await button.waitFor()
    expect(await button.innerText()).toBe('Watch')
    expect(await pressed()).toBe('false')
    expect(await watchers()).toEqual([])
    expect(await page.locator('#watch-hint').innerText()).toContain('Watch to get notified')

    // Commenting watches at once, deleting the comment ends it.
    await page.locator('[data-timeline-view="comments"]').click()
    await page.locator('[data-comment-input] [contenteditable]').fill('Hello')
    await page.locator('[data-comment-add]').click()
    await expect.poll(watchers).toEqual([expect.stringMatching(/Project Owner \(you\) Commented$/)])
    expect(await button.innerText()).toBe('Watching')
    expect(await page.locator('#watch-hint').innerText()).toContain('because you commented')
    await page.locator('[data-comment-delete]').click()
    await page.locator('[data-comment-confirm-delete]').click()
    await expect.poll(watchers).toEqual([])

    // So does being assigned.
    await page.getByRole('button', { name: /Change assignees/ }).click()
    await page.locator('[data-assign-me]').click()
    await expect.poll(watchers).toEqual([expect.stringMatching(/Project Owner \(you\) Assignee$/)])
    await page.keyboard.press('Escape')
    await page.getByRole('listbox').waitFor({ state: 'hidden' })

    // Stopping holds after a reload although the owner is still assigned, and the button keeps focus.
    await button.focus()
    await button.press('Enter')
    await expect.poll(pressed).toBe('false')
    expect(await button.evaluate(element => element === document.activeElement)).toBe(true)
    await waitForIdle(page)
    await reloadPage(page)
    await button.waitFor()
    expect(await pressed()).toBe('false')
    expect(await watchers()).toEqual([])

    // The side panel has the same button as an icon.
    await page.goto(url(`/projects/${projectId}/backlog?card=${prefix}-1`), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Watch', exact: true }).click()
    await page.getByRole('button', { name: 'Watching', exact: true }).waitFor()
    await expect.poll(watchers).toEqual([expect.stringMatching(/Project Owner \(you\) Assignee$/)])
  })

  test('is open to a Viewer, and an archived card only shows its watchers', async () => {
    const prefix = uniquePrefix()
    const { projectId } = await seedCardPage(created => (rows = created), { prefix })
    const viewer = await createTestAccount({ name: 'Sanne Visser' })
    const [person] = await database.select({ id: user.id }).from(user).where(eq(user.email, viewer.email))
    extraUsers = [person!.id]
    await database.insert(projectMember).values({ projectId, userId: person!.id, role: 'viewer' })
    const [seeded] = await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Watch me', backlogSection: 'ready' }).returning()

    const page = await openPage('/login')
    await loginTestAccount(page, viewer)
    await page.goto(url(`/cards/${prefix}-1`), { waitUntil: 'hydration' })
    const button = page.locator('[data-card-watch]')
    await button.click()
    await expect.poll(() => button.getAttribute('aria-pressed')).toBe('true')
    await waitForIdle(page)

    await database.update(card).set({ archivedAt: new Date() }).where(eq(card.id, seeded!.id))
    await reloadPage(page)
    await page.locator('[data-card-watcher]').waitFor()
    expect(await page.locator('[data-card-watcher]').innerText()).toMatch(/Sanne Visser[\s\S]*Watching/)
    expect(await button.count()).toBe(0)
    expect(await page.locator('#watch-hint').count()).toBe(0)
  })
})
