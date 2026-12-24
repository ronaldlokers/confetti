import { describe, expect, test } from 'vitest'

import { setupE2e } from '~~/test/e2e'
import { openPage, waitForIdle } from '~~/test/helpers/page'

describe('page helpers', async () => {
  await setupE2e()

  test('waitForIdle returns after a slow render of the last response', async () => {
    const page = await openPage('/login')
    const rendered = page.locator('[data-rendered]')
    // Also loads Playwright's own script into the page. Doing that later would give the render extra time.
    expect(await rendered.count()).toBe(0)

    // The response arrives, the main thread is busy for 200 ms, and the result is on the page in the frame after that.
    await page.evaluate(() => {
      const render = () => {
        const busyUntil = performance.now() + 200
        while (performance.now() < busyUntil) { /* a slow render */ }
        requestAnimationFrame(() => document.body.setAttribute('data-rendered', ''))
      }
      void fetch('/api/auth/get-session').then(response => response.text()).then(render)
    })
    await waitForIdle(page)

    expect(await rendered.count()).toBe(1)
  })
})
