import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '#server/database/schema/card'
import { cardComment } from '#server/database/schema/comment'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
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
})
