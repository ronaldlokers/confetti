/// <reference lib="dom" />
import { and, eq, isNull, sql } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { cardAssignee } from '~~/server/database/schema/card-assignee'
import { cardWatch } from '~~/server/database/schema/card-watch'
import { notification } from '~~/server/database/schema/notification'
import { projectMember } from '~~/server/database/schema/project-member'
import { createCard } from '~~/server/services/cards/create-card'
import { createComment } from '~~/server/services/cards/create-comment'
import { updateCard } from '~~/server/services/cards/update-card'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { createTestAccount } from '~~/test/fixtures/auth'
import { violations } from '~~/test/helpers/axe'
import { seedCardPage } from '~~/test/helpers/card-page'
import { type E2ePage, reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()
const key = `${prefix}-1`
// Before the project's cleanup: hooks run last to first, and the project's history refers to this account.
let colleague: string | undefined
afterEach(async () => {
  if (colleague) await database.delete(user).where(eq(user.email, colleague))
  colleague = undefined
})

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

/** The owner is signed in and created the card, so they watch it. Robin, a member, makes the changes. */
async function seed(size = { width: 1280, height: 900 }) {
  const { page, projectId } = await seedCardPage(created => (rows = created), { prefix })
  await page.setViewportSize(size)
  const ownerId = rows.userId!
  const account = await createTestAccount({ name: 'Robin' })
  colleague = account.email
  const [robin] = await database.select({ id: user.id }).from(user).where(eq(user.email, account.email))
  await database.insert(projectMember).values({ projectId, userId: robin!.id, role: 'member' })
  await createCard(database, ownerId, projectId, { title: 'Party', description: null, backlogSection: 'ready' })
  const comment = (body: string) => createComment(database, robin!.id, key, body)
  return { page, projectId, ownerId, robinId: robin!.id, comment }
}

const visit = (page: E2ePage, path: string) => page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
const bell = (page: E2ePage) => page.locator('[data-notification-bell]:visible')
const listed = (page: E2ePage) => page.locator('main [data-notification]')
const unreadOf = async (userId: string) => (await database.select().from(notification).where(and(eq(notification.userId, userId), isNull(notification.readAt)))).length
/** Waits for the live connection, so a change made now is heard. */
async function openLive(page: E2ePage, path: string) {
  const ready = page.waitForResponse(response => response.url().endsWith('/api/v1/live'))
  await visit(page, path)
  await ready
}

describe('notifications', { timeout: 90_000 }, async () => {
  await setupE2e()

  test('the bell counts live, and opening a notification marks that one read and jumps to its comment', async () => {
    const { page, projectId, ownerId, robinId, comment } = await seed()
    for (let index = 0; index < 12; index++) await createComment(database, ownerId, key, `Filler ${index}\n\nMore\n\nand more`)
    await openLive(page, `/projects/${projectId}/backlog`)
    expect(await bell(page).getAttribute('aria-label')).toBe('Notifications')
    await bell(page).click()
    const dialog = page.getByRole('dialog', { name: 'Notifications' })
    await expect.poll(() => dialog.innerText()).toContain('All caught up')

    // Live, with the popover open: no reload.
    const first = await comment(`Hello [@Owner](/people/${ownerId})`)
    for (let index = 0; index < 12; index++) await createComment(database, ownerId, key, `Later ${index}\n\nMore\n\nand more`)
    await updateCard(database, robinId, key, { status: 'in_progress' })
    await expect.poll(() => bell(page).getAttribute('aria-label')).toBe('Notifications, 2 unread')
    const links = dialog.locator('[data-notification-link]')
    await expect.poll(() => links.allTextContents()).toEqual([expect.stringMatching(/^\s*Robin\s+changed the status/), expect.stringMatching(/^\s*Robin\s+mentioned you/)])
    // What a screen reader hears.
    expect(await dialog.getByRole('link', { name: `Robin mentioned you ${key} Party unread Hello @Owner` }).count()).toBe(1)

    await links.nth(1).click()
    await page.waitForURL(`**/cards/${key}#comment-${first.id}`)
    const target = page.locator(`[data-comment="${first.id}"]`)
    await expect.poll(() => target.getAttribute('data-comment-target')).toBe('true')
    await expect.poll(() => target.evaluate((element) => {
      const { top, bottom } = element.getBoundingClientRect()
      return top >= 0 && bottom <= innerHeight
    })).toBe(true)
    await expect.poll(() => bell(page).getAttribute('aria-label')).toBe('Notifications, 1 unread')
    await expect.poll(() => unreadOf(ownerId)).toBe(1)
    expect(await dialog.count()).toBe(0)
    await expect.poll(() => target.getAttribute('data-comment-target')).toBe(null)
  })

  test('visiting the card another way leaves its notification unread', async () => {
    const { page, ownerId, comment } = await seed()
    await comment('Hi')
    await visit(page, `/cards/${key}`)
    expect(await bell(page).getAttribute('aria-label')).toBe('Notifications, 1 unread')
    expect(await unreadOf(ownerId)).toBe(1)
  })

  test('the inbox marks rows read and unread, filters, and marks all read with Shift+M', async () => {
    const { page, ownerId, comment } = await seed()
    for (const body of ['One', 'Two', 'Three']) await comment(body)
    await openLive(page, '/')
    // G then I, from anywhere.
    await page.keyboard.press('g')
    await page.keyboard.press('i')
    await page.waitForURL('**/inbox')
    const excerpts = () => listed(page).locator('[data-notification-excerpt]').allInnerTexts()
    await expect.poll(excerpts).toEqual(['Three', 'Two', 'One'])
    expect(await page.getByRole('region', { name: 'Today' }).count()).toBe(1)

    // A new one arrives by itself.
    await comment('Four')
    await expect.poll(excerpts).toEqual(['Four', 'Three', 'Two', 'One'])

    await listed(page).nth(0).hover()
    await listed(page).nth(0).getByRole('button', { name: 'Mark as read' }).click()
    await expect.poll(() => listed(page).nth(0).getByRole('button', { name: 'Mark as unread' }).count()).toBe(1)
    await expect.poll(() => unreadOf(ownerId)).toBe(3)

    // In the unread filter a row leaves at once, and the focus goes to the row that takes its place.
    await page.locator('[data-inbox-filter="unread"]').click()
    await expect.poll(excerpts).toEqual(['Three', 'Two', 'One'])
    await listed(page).nth(1).hover()
    await listed(page).nth(1).getByRole('button', { name: 'Mark as read' }).click()
    await expect.poll(excerpts).toEqual(['Three', 'One'])
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('li')?.textContent ?? '')).toContain('One')
    await waitForIdle(page)
    expect(await excerpts()).toEqual(['Three', 'One'])

    await page.keyboard.press('Shift+M')
    await expect.poll(() => page.locator('main [data-caught-up]').count()).toBe(1)
    await expect.poll(() => unreadOf(ownerId)).toBe(0)
    await expect.poll(() => bell(page).getAttribute('aria-label')).toBe('Notifications')
    await page.getByRole('button', { name: 'Show all' }).click()
    await expect.poll(excerpts).toEqual(['Four', 'Three', 'Two', 'One'])
    await listed(page).nth(0).hover()
    await listed(page).nth(0).getByRole('button', { name: 'Mark as unread' }).click()
    await reloadPage(page)
    expect(await bell(page).getAttribute('aria-label')).toBe('Notifications, 1 unread')
  })

  test('unwatching from a row offers Undo, and hides itself while not watching', async () => {
    const { page, ownerId, comment } = await seed()
    await comment('One')
    await comment('Two')
    await visit(page, '/inbox')
    const unwatch = page.locator('main').getByRole('button', { name: 'Unwatch card' })
    const stored = async () => (await database.select({ watching: cardWatch.watching }).from(cardWatch).where(eq(cardWatch.userId, ownerId)))[0]?.watching
    await expect.poll(() => unwatch.count()).toBe(2)
    await listed(page).nth(0).hover()
    await unwatch.nth(0).click()
    // Both rows are about the card.
    await expect.poll(() => unwatch.count()).toBe(0)
    expect(await stored()).toBe(false)
    await waitForIdle(page)
    expect(await unwatch.count()).toBe(0)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => unwatch.count()).toBe(2)
    expect(await stored()).toBe(true)
  })

  test('older notifications load 50 at a time and stay loaded when a new one arrives', async () => {
    const { page, ownerId, comment } = await seed()
    for (let index = 0; index < 52; index++) await comment(`Note ${index}`)
    await database.update(notification).set({ createdAt: sql`${notification.createdAt} - interval '30 days'` }).where(eq(notification.userId, ownerId))
    await openLive(page, '/inbox')
    await expect.poll(() => listed(page).count()).toBe(50)
    expect(await page.locator('[data-inbox-filter="unread"]').innerText()).toContain('52')
    expect(await page.getByRole('region', { name: 'Older' }).count()).toBe(1)
    await page.locator('[data-load-more]').click()
    await expect.poll(() => listed(page).count()).toBe(52)
    expect(await page.locator('[data-load-more]').count()).toBe(0)
    await comment('Newest')
    await expect.poll(() => listed(page).count()).toBe(53)
    expect(await listed(page).nth(0).innerText()).toContain('Newest')
  })

  test('a small screen has the inbox in the drawer, and no bell or row actions', async () => {
    const { page, ownerId, comment } = await seed({ width: 390, height: 844 })
    await comment('One')
    await comment('Two')
    await visit(page, '/')
    expect(await bell(page).count()).toBe(0)
    await page.getByRole('button', { name: 'Open navigation' }).click()
    const link = page.locator('[data-inbox-link]:visible')
    await expect.poll(() => link.innerText()).toMatch(/Inbox\s*2/)
    expect(await bell(page).count()).toBe(0)
    await link.click()
    await page.waitForURL('**/inbox')
    await expect.poll(() => listed(page).count()).toBe(2)
    expect(await page.locator('[data-notification-actions]:visible').count()).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.locator('[data-mark-all-mobile]').click()
    await expect.poll(() => unreadOf(ownerId)).toBe(0)
    await expect.poll(() => page.locator('[data-mark-all-mobile]').count()).toBe(0)
  })

  test('the collapsed sidebar keeps the bell above the button that expands it', async () => {
    const { page, comment } = await seed()
    await comment('One')
    await visit(page, '/')
    await page.getByRole('button', { name: 'Collapse sidebar' }).click()
    const expand = page.getByRole('button', { name: 'Expand sidebar' })
    await expect.poll(async () => {
      const [above, below] = [await bell(page).boundingBox(), await expand.boundingBox()]
      return !!above && !!below && above.y + above.height <= below.y && above.x >= 0 && above.x + above.width <= 56
    }).toBe(true)
    expect(await bell(page).getAttribute('aria-label')).toBe('Notifications, 1 unread')
  })

  test('G then I on a card opens the inbox without the card taking the I for itself', async () => {
    const { page } = await seed()
    const assignees = async () => (await database.select().from(cardAssignee)).filter(row => row.userId === rows.userId).length
    await visit(page, `/cards/${key}`)
    await expect.poll(() => page.locator('[data-card-assignees-trigger]').isEnabled()).toBe(true)
    await page.keyboard.press('g')
    await page.keyboard.press('i')
    await page.waitForURL('**/inbox')
    await waitForIdle(page)
    expect(await assignees()).toBe(0)
    // On its own the I still assigns.
    await visit(page, `/cards/${key}`)
    await expect.poll(() => page.locator('[data-card-assignees-trigger]').isEnabled()).toBe(true)
    await page.keyboard.press('i')
    await expect.poll(assignees).toBe(1)
  })

  test.each(['light', 'dark'] as const)('the inbox and the bell have no axe violations in %s mode', async (colorScheme) => {
    const { page, robinId, comment } = await seed()
    await page.emulateMedia({ colorScheme })
    await comment('One')
    await updateCard(database, robinId, key, { status: 'in_progress' })
    await visit(page, '/inbox')
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(colorScheme === 'dark')
    await expect.poll(() => listed(page).count()).toBe(2)
    expect(await violations(page)).toEqual([])
    await bell(page).click()
    await expect.poll(() => page.getByRole('dialog', { name: 'Notifications' }).locator('[data-notification]').count()).toBe(2)
    // The popover fades in: contrast is only right once it is there.
    await expect.poll(() => violations(page)).toEqual([])
  })
})
