import { createPage, url, waitForHydration } from '@nuxt/test-utils/e2e'
import type { BrowserContextOptions, Page, Request } from 'playwright-core'

/** The page type of openPage: Playwright's page, whose goto also accepts waitUntil: 'hydration'. */
export type E2ePage = Awaited<ReturnType<typeof createPage>>

// The only place that may call createPage (see eslint.config.mjs). Every e2e page comes from here, so
// every navigation waits for hydration AND for the app's API requests, and a reload never cuts off a save.

// Milliseconds added to every API response, so a fast machine behaves like a loaded CI runner. Set in vitest.config.ts.
const apiDelay = Number(process.env.E2E_API_DELAY ?? 0)

const inFlight = new WeakMap<Page, Set<Request>>()
const opened = new Set<E2ePage>()

// The live updates stream stays open as long as the page, so it never counts as a request in flight.
const isApi = (request: Request) => {
  const { pathname } = new URL(request.url())
  return pathname.startsWith('/api/') && pathname !== '/api/v1/live'
}
const isWrite = (request: Request) => !['GET', 'HEAD'].includes(request.method())

// Two animation frames, so requests started by handlers that just ran have been issued.
const settleFrames = (page: Page) =>
  page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))

// Resolves once two frames have passed with no API request (or only no write) in flight. The frames come after the
// last response, so the page has rendered it, and a request that this render starts is waited for too.
async function waitForApi(page: E2ePage, only?: (request: Request) => boolean) {
  const pending = () => [...inFlight.get(page)!].filter(request => !only || only(request))
  await settleFrames(page)
  while (pending().length) {
    while (pending().length) await new Promise(resolve => setTimeout(resolve, 20))
    await settleFrames(page)
  }
}

/** Waits until the app has no API request in flight and has rendered the last response: its data is on the page and its saves are done. */
export const waitForIdle = (page: E2ePage) => waitForApi(page)

/** Waits until every page opened so far has finished its saves. Cleanup calls it, so a late save cannot write rows after the test's rows were deleted. */
export async function settleOpenPages() {
  const pages = [...opened]
  opened.clear()
  await Promise.all(pages.filter(page => !page.isClosed()).map(page => waitForApi(page, isWrite).catch(() => {})))
}

/** Reloads once every save is done, then waits for hydration and for the data to arrive. */
export async function reloadPage(page: E2ePage) {
  await waitForApi(page, isWrite)
  await page.reload()
  await waitForHydration(page, page.url(), 'hydration')
  await waitForIdle(page)
}

/**
 * The auth client marks the session as changed 10 ms after a sign-in. This holds that back, so a page that moves
 * on before the session is fresh fails every time. Reload the page afterwards.
 */
export const slowSessionSignal = (page: E2ePage) => page.addInitScript(() => {
  const later = window.setTimeout.bind(window)
  window.setTimeout = ((run: TimerHandler, ms?: number, ...args: unknown[]) => later(run, ms === 10 ? 5000 : ms, ...args)) as typeof window.setTimeout
})

/** A page whose navigations resolve when the app is hydrated and its data is loaded. */
export async function openPage(path?: string, options?: BrowserContextOptions) {
  const page = await createPage(undefined, options)
  const requests = new Set<Request>()
  inFlight.set(page, requests)
  opened.add(page)
  const track = (request: Request) => isApi(request) && requests.add(request)
  const done = (request: Request) => requests.delete(request)
  page.on('request', track)
  page.on('requestfinished', done)
  page.on('requestfailed', done)

  if (apiDelay > 0) {
    await page.route('**/api/**', async (route) => {
      await new Promise(resolve => setTimeout(resolve, apiDelay))
      await route.continue()
    })
  }

  const goto = page.goto.bind(page)
  page.goto = async (target, gotoOptions) => {
    // Navigating away would cut off a save that is still on its way.
    await waitForApi(page, isWrite)
    const response = await goto(target, gotoOptions)
    await waitForIdle(page)
    return response
  }

  if (path) await page.goto(url(path), options?.javaScriptEnabled === false ? {} : { waitUntil: 'hydration' })
  return page
}
