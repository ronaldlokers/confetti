import { url } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

describe('hydration on direct page loads', { timeout: 60000 }, async () => {
  await setupE2e()

  test('no page logs a hydration mismatch', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix })
    await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'A card', backlogSection: 'ready' })
    const warnings: string[] = []
    page.on('console', (message) => {
      if (message.text().includes('Hydration')) warnings.push(message.text())
    })

    for (const path of [`/projects/${projectId}`, `/projects/${projectId}/backlog`, `/projects/${projectId}/board`, `/projects/${projectId}/epics`, `/projects/${projectId}/settings`, `/cards/${prefix}-1`]) {
      await page.goto(url(path), { waitUntil: 'hydration' })
      // The sidebar's accordion for the current project is open in the server HTML already.
      await expect.poll(() => page.getByRole('link', { name: 'Backlog' }).count()).toBeGreaterThan(0)
      expect(warnings, path).toEqual([])
    }
  })
})
