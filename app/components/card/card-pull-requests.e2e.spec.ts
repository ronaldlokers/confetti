import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { connectedRepository } from '~~/server/database/schema/connected-repository'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

let created: CreatedRows = {}

registerCleanup(() => {
  const rows = created
  created = {}
  return rows
})

describe('pull requests on a card', async () => {
  await setupE2e()

  test('a webhook adds a line by the connector to the open card', async () => {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage((rows) => {
      created = rows
    }, { prefix })
    await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Link me' })
    const repositoryId = `repo-${prefix}`
    await database.insert(connectedRepository).values({ connectorId: 'fixture', projectId, externalId: repositoryId, name: 'example/confetti', url: 'https://fixture.test/confetti' })
    await page.goto(new URL(`/cards/${prefix}-1`, page.url()).href, { waitUntil: 'hydration' })
    const line = page.locator('[data-activity-entry]', { hasText: 'confetti#7' })
    expect(await line.count()).toBe(0)

    const url = 'https://fixture.test/confetti/7'
    const response = await fetch(new URL('/api/connectors/fixture/webhook', page.url()), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fixture-signature': 'valid' },
      body: JSON.stringify({ answer: { pullRequest: {
        repositoryId, id: `pr-${prefix}`, number: 7, url, title: `Work on ${prefix}-1`, description: '', branch: 'work', state: 'open', fork: false, updatedAt: '2026-01-01T10:00:00Z'
      } } })
    })
    expect(response.ok).toBe(true)

    await expect.poll(() => line.count()).toBe(1)
    expect(await line.locator('[data-app-badge]').innerText()).toBe('App')
    const link = line.getByRole('link', { name: 'confetti#7' })
    expect(await link.getAttribute('href')).toBe(url)
  })
})
