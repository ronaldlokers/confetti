import { randomUUID } from 'node:crypto'

import { eq, inArray } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { cardComment, cardCommentVersion } from '~~/server/database/schema/comment'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage, type E2ePage as Page } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let created: CreatedRows = {}
let otherUserId: string | undefined

registerCleanup(() => {
  const rows = created
  created = {}
  return rows
})

// The other author is not a tracked account: remove their comments, then them, whatever order the hooks run in.
afterEach(async () => {
  if (!otherUserId) return
  const id = otherUserId
  otherUserId = undefined
  const theirs = database.select({ id: cardComment.id }).from(cardComment).where(eq(cardComment.authorId, id))
  await database.delete(cardCommentVersion).where(inArray(cardCommentVersion.commentId, theirs))
  await database.delete(cardComment).where(eq(cardComment.authorId, id))
  await database.delete(user).where(eq(user.id, id))
})

async function seedIssue() {
  const seeded = await seedCardPage((rows) => {
    created = rows
  }, { prefix })
  const [issue] = await database.insert(card).values({ projectId: seeded.projectId, number: 1, rank: 1, title: 'Discuss me' }).returning()
  return { ...seeded, issueId: issue!.id, ownerId: created.userId! }
}

async function seedCreatedEvent(projectId: string, issueId: string, actorId: string, minute: number) {
  await database.insert(domainEvent).values({
    actorId, projectId, aggregateType: 'card', aggregateId: issueId, version: 1, type: 'card.created',
    occurredAt: new Date(Date.UTC(2026, 0, 1, 10, minute)),
    payload: { key: `${prefix}-1`, title: 'Discuss me', description: null, backlogSection: 'inbox', status: 'todo', rank: 1 }
  })
}

async function seedComment(cardId: string, authorId: string, body: string, minute: number, deleted = false) {
  const createdAt = new Date(Date.UTC(2026, 0, 1, 10, minute))
  const [comment] = await database.insert(cardComment).values({
    cardId, authorId, createdAt, ...(deleted ? { deletedAt: createdAt, deletedById: authorId } : {})
  }).returning()
  await database.insert(cardCommentVersion).values({ commentId: comment!.id, version: 1, body, editorId: authorId, createdAt })
  return comment!.id
}

const comments = (page: Page) => page.locator('[data-card-comments] [data-comment]')

describe('card comments', async () => {
  await setupE2e()

  test('adds, edits and deletes an own comment by keyboard without a reload', { timeout: 60_000 }, async () => {
    const { page } = await seedIssue()
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const section = page.locator('[data-card-comments]')
    await expect.poll(() => section.getByText('Nothing here yet.').isVisible()).toBe(true)
    // The comment box only lives on the Comments view.
    expect(await section.locator('[data-comment-composer]').count()).toBe(0)
    await section.getByRole('button', { name: 'Comments' }).click()
    await expect.poll(() => section.getByText('No comments yet.').isVisible()).toBe(true)

    // A blank comment is refused next to the editor and nothing is posted.
    const input = section.getByRole('textbox', { name: 'Add a comment' })
    await input.fill('   ')
    await section.locator('[data-comment-add]').click()
    await expect.poll(() => section.getByText('Write something before saving.').isVisible()).toBe(true)
    expect(await input.getAttribute('aria-invalid')).toBe('true')
    expect(await input.getAttribute('aria-describedby')).toBe('comment-add-error')

    // A failed save keeps the text and says so next to the editor.
    await page.route('**/comments', route => route.request().method() === 'POST' ? route.abort() : route.fallback())
    await input.fill('Ship ')
    await input.press('Control+b')
    await input.pressSequentially('it')
    await input.press('Control+b')
    await input.pressSequentially(' <script>alert(1)</script>')
    await input.press('Control+Enter')
    await expect.poll(() => section.getByText('The comment could not be saved. Your text is kept; try again.').isVisible()).toBe(true)
    expect(await input.innerText()).toBe('Ship it <script>alert(1)</script>')
    await page.unroute('**/comments')

    // Ctrl+Enter posts; the Markdown renders through the safe renderer and the composer empties.
    await input.press('Control+Enter')
    await expect.poll(() => comments(page).count()).toBe(1)
    const first = comments(page).first()
    expect(await first.locator('[data-comment-body] strong').innerText()).toBe('it')
    expect(await first.locator('[data-comment-body] script').count()).toBe(0)
    expect(await first.innerText()).toContain('Project Owner')
    await expect.poll(async () => (await input.innerText()).trim()).toBe('')
    expect(await input.getAttribute('aria-invalid')).toBeNull()

    // Edit: Escape cancels and returns focus to the edit button; Ctrl+Enter saves and marks it edited.
    const edit = first.getByRole('button', { name: 'Edit comment by Project Owner' })
    await edit.click()
    const editor = first.getByRole('textbox', { name: 'Edit comment' })
    await editor.press('Escape')
    await expect.poll(() => edit.evaluate(element => element === document.activeElement)).toBe(true)
    expect(await first.locator('[data-comment-edited]').count()).toBe(0)

    await edit.click()
    await editor.fill('Shipped')
    await editor.press('Control+Enter')
    await expect.poll(() => first.locator('[data-comment-body]').innerText()).toBe('Shipped')
    expect(await first.locator('[data-comment-edited]').innerText()).toBe('· edited')

    // Delete asks first; the comment stays as a tombstone without actions.
    await first.getByRole('button', { name: 'Delete comment by Project Owner' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete this comment?' })
    await dialog.waitFor()
    await dialog.locator('[data-comment-confirm-delete]').click()
    await dialog.waitFor({ state: 'detached' })
    await expect.poll(() => first.locator('[data-comment-deleted]').innerText()).toMatch(/^Project Owner deleted a comment · \w{3} \d{1,2}/)
    expect(await first.getByRole('button').count()).toBe(0)
    expect(await first.locator('[data-comment-edited]').count()).toBe(0)

    // The server agrees after a reload.
    await reloadPage(page)
    await expect.poll(() => comments(page).first().locator('[data-comment-deleted]').isVisible()).toBe(true)
  })

  test('lists comments newest first and offers actions only on the user\'s own', { timeout: 60_000 }, async () => {
    const { page, issueId, ownerId } = await seedIssue()
    otherUserId = randomUUID()
    await database.insert(user).values({ id: otherUserId, name: 'Other Person', email: `${otherUserId}@example.com` })
    await seedComment(issueId, ownerId, 'Mine, later', 2)
    await seedComment(issueId, otherUserId, 'Theirs, first', 1)
    await seedComment(issueId, otherUserId, 'Gone', 3, true)

    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    await expect.poll(() => comments(page).count()).toBe(3)
    const [gone, mine, theirs] = [0, 1, 2].map(index => comments(page).nth(index))

    expect(await theirs!.locator('[data-comment-body]').innerText()).toBe('Theirs, first')
    expect(await theirs!.getByRole('button').count()).toBe(0)
    expect(await mine!.locator('[data-comment-body]').innerText()).toBe('Mine, later')
    expect(await mine!.getByRole('button').count()).toBe(2)
    expect(await gone!.locator('[data-comment-deleted]').isVisible()).toBe(true)
    expect(await gone!.innerText()).not.toContain('Gone')
  })

  test('switches between mixed, comments and activity views and keeps the view through a reload', { timeout: 60_000 }, async () => {
    const { page, projectId, issueId, ownerId } = await seedIssue()
    await seedComment(issueId, ownerId, 'Later remark', 2)
    await seedComment(issueId, ownerId, 'Withdrawn', 3, true)
    await seedCreatedEvent(projectId, issueId, ownerId, 1)

    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const section = page.locator('[data-card-comments]')
    const rows = () => section.locator('ol > li').evaluateAll(items => items.map(item =>
      item.hasAttribute('data-comment') ? (item.querySelector('[data-comment-deleted]') ? 'tombstone' : 'comment') : 'activity'))
    const pressed = () => section.locator('[data-timeline-view][aria-pressed="true"]').innerText()

    // Mixed by default, newest first: the tombstone, the comment, then the creation.
    await expect.poll(rows).toEqual(['tombstone', 'comment', 'activity'])
    expect(await pressed()).toBe('Mixed')
    expect(new URL(page.url()).searchParams.has('timeline')).toBe(false)

    await section.getByRole('button', { name: 'Comments' }).click()
    await expect.poll(rows).toEqual(['tombstone', 'comment'])
    expect(new URL(page.url()).searchParams.get('timeline')).toBe('comments')

    await reloadPage(page)
    await expect.poll(rows).toEqual(['tombstone', 'comment'])
    expect(await pressed()).toBe('Comments')
    expect(await section.locator('[data-comment-composer]').isVisible()).toBe(true)

    await section.getByRole('button', { name: 'Activity' }).click()
    await expect.poll(rows).toEqual(['activity'])
    expect(await section.innerText()).not.toContain('Later remark')
    expect(await section.locator('[data-comment-composer]').count()).toBe(0)
    expect(new URL(page.url()).searchParams.get('timeline')).toBe('activity')

    await section.getByRole('button', { name: 'Mixed' }).click()
    await expect.poll(rows).toEqual(['tombstone', 'comment', 'activity'])
    expect(await section.locator('[data-comment-composer]').count()).toBe(0)
    expect(new URL(page.url()).searchParams.has('timeline')).toBe(false)
  })
})
