import type { Page } from 'playwright-core'
import { setup } from '@nuxt/test-utils/e2e'
import { inject } from 'vitest'

// Every e2e file uses the one server the global setup built and started.
export const setupE2e = () => setup({ browser: true, host: inject('e2eHost') })

declare module 'vitest' {
  export interface ProvidedContext {
    e2eHost: string
  }
}

// Resolves after the browser has run its pending event handlers and painted twice. For "nothing happened"
// checks: the click or key press has been fully handled, with no fixed pause.
export const settle = (page: Page) =>
  page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
