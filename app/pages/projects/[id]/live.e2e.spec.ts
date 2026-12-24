/// <reference lib="dom" />
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { notification } from '~~/server/database/schema/notification'
import { projectMember } from '~~/server/database/schema/project-member'
import { createCard } from '~~/server/services/cards/create-card'
import { createComment } from '~~/server/services/cards/create-comment'
import { updateCard } from '~~/server/services/cards/update-card'
import { settle, setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { seedCardPage } from '~~/test/helpers/card-page'
import { type E2ePage, openPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

// Someone else's changes, made straight through the services, show up in a page that is open.

const prefix = uniquePrefix()
let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})
let stranger: string | undefined
afterEach(async () => {
  if (stranger) await database.delete(user).where(eq(user.email, stranger))
  stranger = undefined
})

/** Counts the signals the page has heard, by kind, in `window.heard`. */
async function countSignals(page: E2ePage) {
  await page.addInitScript(() => {
    const heard: Record<string, number> = {}
    Object.assign(window, { heard })
    window.EventSource = class extends EventSource {
      constructor(address: string | URL, options?: EventSourceInit) {
        super(address, options)
        for (const kind of ['ready', 'project', 'user']) this.addEventListener(kind, () => (heard[kind] = (heard[kind] ?? 0) + 1))
      }
    }
  })
}
const heard = (page: E2ePage, kind: string) => page.evaluate(name => (window as unknown as { heard: Record<string, number> }).heard[name] ?? 0, kind)

async function open(page: E2ePage, path: string) {
  await countSignals(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
  await expect.poll(() => heard(page, 'ready')).toBe(1)
}

async function seed() {
  const { page, projectId } = await seedCardPage(created => (rows = created), { prefix })
  await database.insert(card).values([
    { projectId, number: 1, rank: 1, title: 'First', backlogSection: 'ready' },
    { projectId, number: 2, rank: 2, title: 'Second', backlogSection: 'ready' }
  ])
  return { page, projectId, ownerId: rows.userId! }
}

describe('live updates', { timeout: 90_000 }, async () => {
  await setupE2e()

  test('the backlog follows changes, keeps a search, and waits while a card is being moved', async () => {
    const { page, projectId, ownerId } = await seed()
    await open(page, `/projects/${projectId}/backlog`)
    const row = (number: number) => page.locator(`[data-card-row="${prefix}-${number}"]`)

    await updateCard(database, ownerId, `${prefix}-2`, { title: 'Second, renamed' })
    await expect.poll(() => row(2).innerText()).toContain('Second, renamed')

    // Someone else's new card that does not match leaves the search alone, unlike a card created here.
    const search = page.getByRole('searchbox')
    await search.fill('second')
    await expect.poll(() => row(1).count()).toBe(0)
    await createCard(database, ownerId, projectId, { title: 'Third', description: null, backlogSection: 'ready' })
    await updateCard(database, ownerId, `${prefix}-2`, { title: 'Second again' })
    await expect.poll(() => row(2).innerText()).toContain('Second again')
    expect(await search.inputValue()).toBe('second')
    await search.fill('')
    await expect.poll(() => row(3).count()).toBe(1)

    // While a card is held the list stays as it is.
    await row(1).getByRole('button', { name: `Reorder ${prefix}-1` }).focus()
    await page.keyboard.press(' ')
    await expect.poll(() => page.locator('[data-keyboard-hint]').count()).toBe(1)
    const before = await heard(page, 'project')
    await updateCard(database, ownerId, `${prefix}-2`, { title: 'Second while moving' })
    await expect.poll(() => heard(page, 'project')).toBeGreaterThan(before)
    // A refresh would start with the signal itself, so it would be done by now.
    await settle(page)
    await waitForIdle(page)
    expect(await row(2).innerText()).toContain('Second again')
    await page.keyboard.press('Escape')
    await expect.poll(() => row(2).innerText()).toContain('Second while moving')
  })

  test('the board follows a card to another column', async () => {
    const { page, projectId, ownerId } = await seed()
    await open(page, `/projects/${projectId}/board`)
    const column = page.locator('[data-board-cards]').nth(1)
    expect(await column.locator(`[data-board-card="${prefix}-1"]`).count()).toBe(0)
    await updateCard(database, ownerId, `${prefix}-1`, { status: 'in_progress' })
    await expect.poll(() => column.locator(`[data-board-card="${prefix}-1"]`).count()).toBe(1)
  })

  test('the open card and its timeline follow changes, and what is being typed stays', async () => {
    const { page, ownerId } = await seed()
    await open(page, `/cards/${prefix}-1?timeline=comments`)
    const draft = page.locator('[data-comment-composer]').getByRole('textbox')
    await draft.fill('Half a thought')
    await page.getByRole('heading', { level: 1 }).click()
    const title = page.locator('input:focus')
    await title.fill('My title')

    await updateCard(database, ownerId, `${prefix}-1`, { title: 'Their title', priority: 'high' })
    await createComment(database, ownerId, `${prefix}-1`, 'Their comment')
    await expect.poll(() => page.locator('[data-comment]').allInnerTexts()).toEqual([expect.stringContaining('Their comment')])
    await expect.poll(() => page.locator('main').getByText('High', { exact: true }).count()).toBeGreaterThan(0)
    expect(await title.inputValue()).toBe('My title')
    expect(await draft.innerText()).toBe('Half a thought')

    await title.press('Escape')
    await expect.poll(() => page.getByRole('heading', { level: 1 }).innerText()).toContain('Their title')
  })

  test('only people in the project hear about it, and only the person themselves about their notifications', async () => {
    const { page, projectId, ownerId } = await seed()
    await open(page, `/projects/${projectId}/backlog`)
    const account = await createTestAccount({ name: 'Stranger' })
    stranger = account.email
    const other = await openPage('/login')
    await loginTestAccount(other, account)
    await open(other, '/')
    const [them] = await database.select({ id: user.id }).from(user).where(eq(user.email, account.email))

    await updateCard(database, ownerId, `${prefix}-1`, { title: 'Private' })
    await expect.poll(() => heard(page, 'project')).toBe(1)

    // The stranger joins and hears the next change: exactly one, so the first never came.
    await database.insert(projectMember).values({ projectId, userId: them!.id, role: 'viewer' })
    await updateCard(database, ownerId, `${prefix}-1`, { title: 'Shared' })
    await expect.poll(() => heard(page, 'project')).toBe(2)
    await expect.poll(() => heard(other, 'project')).toBe(1)

    const [first] = await database.select({ id: card.id }).from(card).where(and(eq(card.projectId, projectId), eq(card.number, 1)))
    const [event] = await database.select({ id: domainEvent.id }).from(domainEvent).where(eq(domainEvent.projectId, projectId)).limit(1)
    await database.insert(notification).values({ userId: ownerId, projectId, cardId: first!.id, eventId: event!.id, reason: 'watching' })
    await expect.poll(() => heard(page, 'user')).toBe(1)
    expect(await heard(other, 'user')).toBe(0)
  })
})
