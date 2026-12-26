import { url } from '@nuxt/test-utils/e2e'
import { describe, expect, test } from 'vitest'

import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, registerCleanup } from '~~/test/e2e-cleanup'
import { box, seedCardPage } from '~~/test/helpers/card-page'
import { waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

let rows: CreatedRows = {}
registerCleanup(() => rows)

describe('card page on a phone', { timeout: 120000 }, async () => {
  await setupE2e()

  test('keeps the actions on one line and says what was set at creation on one line', async () => {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix, context: { viewport: { width: 390, height: 844 } } })
    // A done card is the widest header: it has Reopen too.
    const created = await page.request.post(url(`/api/v1/projects/${projectId}/cards`), {
      data: { title: 'Phone header', backlogSection: 'ready', status: 'done', priority: 'high', estimate: 3 }
    })
    expect(created.status()).toBe(201)

    await page.goto(url(`/cards/${prefix}-1`), { waitUntil: 'hydration' })
    await waitForIdle(page)
    const actions = ['[data-card-watch]', '[data-card-archive]', '[data-card-delete]', '[data-card-reopen]']
    const tops = await Promise.all(actions.map(async (selector) => {
      const bounds = await box(page.locator(selector))
      return Math.round(bounds.y + bounds.height / 2)
    }))
    const key = await box(page.locator('[data-card-detail] header [data-card-key], [data-card-detail] header > div > :first-child').first())
    for (const middle of tops) expect(Math.abs(middle - (key.y + key.height / 2))).toBeLessThan(3)
    expect((await box(page.locator('[data-card-reopen]'))).x + 44).toBeLessThanOrEqual(390)

    const lines = page.locator('[data-activity-text]')
    await expect.poll(async () => (await lines.allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim()))
      .toEqual(['Project Owner created this issue in Ready with High priority as Done, 3 pts'])
  })
})
