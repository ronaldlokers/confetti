import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '#server/database/schema/card'
import { cardComment } from '#server/database/schema/comment'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()
let created: CreatedRows = {}

registerCleanup(() => {
  const rows = created
  created = {}
  return rows
})

async function seed() {
  const seeded = await seedCardPage((rows) => {
    created = rows
  }, { prefix })
  const [issue] = await database.insert(card).values({ projectId: seeded.projectId, number: 1, rank: 1, title: 'Existing issue' }).returning()
  const cards = async (title: string) => (await database.select({ title: card.title }).from(card).where(eq(card.projectId, seeded.projectId)))
    .filter(row => row.title === title).length
  const comments = () => database.$count(cardComment, eq(cardComment.cardId, issue!.id))
  return { ...seeded, cards, comments }
}

describe('safe retries', async () => {
  await setupE2e()

  test('requests at the same time with one key create one item on every create endpoint', async () => {
    const { page, projectId, cards, comments } = await seed()
    const send = (path: string, body: object, times: number) => page.evaluate(({ path, body, times }) =>
      Promise.all(Array.from({ length: times }, async () => {
        const response = await fetch(`/api/v1/${path}`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': path }, body: JSON.stringify(body)
        })
        return { status: response.status, body: await response.text() }
      })), { path, body, times })

    const items = [
      { path: `projects/${projectId}/cards`, field: 'title', value: 'Made issue', count: () => cards('Made issue') },
      { path: `projects/${projectId}/epics`, field: 'title', value: 'Made epic', count: () => cards('Made epic') },
      { path: `cards/${prefix}-1/tasks`, field: 'title', value: 'Made task', count: () => cards('Made task') },
      { path: `cards/${prefix}-1/comments`, field: 'body', value: 'Made comment', count: comments }
    ]
    for (const { path, field, value, count } of items) {
      const responses = await send(path, { [field]: value }, 5)
      expect(responses.map(response => response.status), path).toEqual([201, 201, 201, 201, 201])
      expect(new Set(responses.map(response => response.body)).size, path).toBe(1)
      expect(await count(), path).toBe(1)

      const [other] = await send(path, { [field]: 'Something else' }, 1)
      expect(other!.status, path).toBe(409)
      expect(JSON.parse(other!.body), path).toMatchObject({ error: { code: 'conflict' } })
    }
  })

  test('the app creates one item when the response is lost and the person tries again', { timeout: 60_000 }, async () => {
    const { page, projectId, cards, comments } = await seed()
    // Saved by the server, but the browser never hears about it.
    const loseResponse = async () => {
      let lost = false
      await page.route('**/api/v1/**', async (route) => {
        if (lost || route.request().method() !== 'POST') return route.fallback()
        lost = true
        await route.fetch()
        await route.abort()
      })
    }
    const goto = (path: string) => page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })

    await goto(`/projects/${projectId}/epics`)
    await page.locator('[data-epic-new]').click()
    const epicTitle = page.locator('[data-epic-title]')
    await epicTitle.fill('Lost epic')
    await loseResponse()
    await epicTitle.press('Enter')
    await page.locator('[data-epic-create-error]').waitFor()
    expect(await cards('Lost epic')).toBe(1)
    await epicTitle.press('Enter')
    await epicTitle.waitFor({ state: 'detached' })
    expect(await cards('Lost epic')).toBe(1)

    await goto(`/projects/${projectId}/backlog`)
    await page.locator('[data-new-issue]').first().click()
    const dialog = page.getByRole('dialog', { name: 'Create a card' })
    const issueTitle = dialog.getByRole('textbox', { name: 'Title' })
    await issueTitle.fill('Lost issue')
    await loseResponse()
    await issueTitle.press('Control+Enter')
    await dialog.getByRole('alert').waitFor()
    expect(await cards('Lost issue')).toBe(1)
    await issueTitle.press('Control+Enter')
    await dialog.waitFor({ state: 'detached' })
    expect(await cards('Lost issue')).toBe(1)

    await page.getByRole('button', { name: 'Add issue to Inbox' }).click()
    const inline = page.getByPlaceholder('What needs to be done?')
    await inline.fill('Lost inline')
    await loseResponse()
    await inline.press('Enter')
    await page.locator('[data-inline-create]').getByRole('alert').waitFor()
    expect(await cards('Lost inline')).toBe(1)
    await inline.press('Enter')
    await inline.waitFor({ state: 'detached' })
    expect(await cards('Lost inline')).toBe(1)

    await goto(`/cards/${prefix}-1`)
    const tasks = page.locator('[data-card-tasks]')
    await tasks.getByRole('button', { name: 'Add subtask' }).click()
    const task = tasks.locator('form input[type="text"]')
    await task.fill('Lost task')
    await loseResponse()
    await task.press('Enter')
    await page.getByText('Task not created', { exact: true }).waitFor()
    expect(await cards('Lost task')).toBe(1)
    await task.press('Enter')
    await task.waitFor({ state: 'detached' })
    expect(await cards('Lost task')).toBe(1)
    await waitForIdle(page)
    expect(await tasks.locator('ol > li').count()).toBe(1)

    const comment = page.getByRole('textbox', { name: 'Add a comment' })
    await page.locator('[data-card-comments]').getByRole('button', { name: 'Comments' }).click()
    await comment.fill('Lost comment')
    await loseResponse()
    await comment.press('Control+Enter')
    await page.getByText('The comment could not be saved.').waitFor()
    expect(await comments()).toBe(1)
    await comment.press('Control+Enter')
    await expect.poll(async () => (await comment.innerText()).trim()).toBe('')
    await waitForIdle(page)
    expect(await comments()).toBe(1)
    expect(await page.locator('[data-comment]').count()).toBe(1)
  })
})
