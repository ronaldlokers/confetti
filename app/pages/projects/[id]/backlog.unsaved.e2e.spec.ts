import { describe, expect, test } from 'vitest'

import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, registerCleanup } from '~~/test/e2e-cleanup'
import { openBacklogPage } from '~~/test/helpers/backlog-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const created = rows
  rows = {}
  return created
})

describe('backlog unsaved changes', async () => {
  await setupE2e()

  test('leaving the page while a move is still being saved asks the user first', { timeout: 60_000 }, async () => {
    const page = await openBacklogPage([['ready'], ['ready']], created => (rows = created), prefix)
    const handle = page.locator('[data-backlog-section="ready"]').getByRole('button', { name: `Reorder ${prefix}-2` })
    // Browsers only ask after the user has interacted with the page.
    await page.mouse.click(1, 1)
    // Hold the save back, so it is still in flight when the page is left (whatever E2E_API_DELAY is).
    await page.route('**/position', async (route) => {
      await new Promise(resolve => setTimeout(resolve, 2000))
      await route.fallback()
    })
    await handle.focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowUp')
    const save = page.waitForRequest(request => request.method() === 'PATCH' && request.url().includes('/position'), { timeout: 5000 })
    await page.keyboard.press('Enter')
    await save

    // Leaving by address change, like a user typing another URL: the browser must ask first.
    const outcome = Promise.race([
      page.waitForEvent('dialog').then(async (dialog) => {
        await dialog.accept()
        return dialog.type()
      }),
      page.waitForURL('**/login').then(() => 'left without asking')
    ])
    void page.evaluate(() => window.location.assign('/login'))
    expect(await outcome).toBe('beforeunload')
  })
})
