import { readFile } from 'node:fs/promises'

import { url } from '@nuxt/test-utils/e2e'
import type { BrowserContextOptions, Request } from 'playwright-core'
import { expect, test } from 'vitest'

import { setupE2e } from '~~/test/e2e'
import { violations } from '~~/test/helpers/axe'
import { type E2ePage, openPage, waitForIdle } from '~~/test/helpers/page'

await setupE2e()

type Operation = { summary: string }

// Every page here is a logged-out visitor.
async function openReference(options?: BrowserContextOptions) {
  const page = await openPage(undefined, options)
  const requests: Request[] = []
  page.on('request', request => requests.push(request))
  await page.goto(url('/docs/api'), { waitUntil: 'hydration' })
  await page.getByRole('heading', { name: 'Authentication', exact: true }).waitFor()
  return { page, requests }
}

// Scalar names every example box "Example Responses". A best practice, not a WCAG rule, and not ours to rename.
const accessibilityProblems = async (page: E2ePage) => (await violations(page)).filter(line => !line.startsWith('landmark-unique'))

test('a logged-out visitor sees every endpoint, and can download the document', async () => {
  const { page } = await openReference()
  expect(new URL(page.url()).pathname).toBe('/docs/api')

  const document = await (await page.request.get(url('/api/v1/openapi.json'))).json()
  const summaries = Object.values(document.paths as Record<string, Record<string, Operation>>)
    .flatMap(methods => Object.values(methods).map(operation => operation.summary))
  expect(summaries.length).toBeGreaterThan(50)

  // Open every group of the sidebar, then look for each endpoint among its links.
  const closed = page.getByRole('button', { name: /^Open Group/ })
  while (await closed.count()) await closed.first().click()
  const missing = async () => {
    const links = (await page.getByRole('link').allInnerTexts()).join('\n')
    return summaries.filter(summary => !links.includes(summary))
  }
  await expect.poll(missing).toEqual([])

  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download openapi.json' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('openapi.json')
  expect(JSON.parse(await readFile(await file.path(), 'utf8'))).toEqual(document)
})

test('search finds an endpoint', async () => {
  const { page } = await openReference()
  await page.getByRole('button', { name: /search/i }).first().click()
  await page.getByRole('combobox').fill('mark notifications')
  await expect.poll(() => page.getByRole('option').filter({ hasText: '/api/v1/notifications' }).count()).toBeGreaterThan(0)
})

test('the page only talks to its own instance, also when a request is tried', async () => {
  const { page, requests } = await openReference()
  // Endpoints render when they come near the screen.
  await page.evaluate(() => (location.hash = 'tag/projects/GET/api/v1/projects'))
  await page.getByRole('button', { name: /^Test Request/ }).first().click()
  const answer = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/projects')
  await page.getByRole('button', { name: /^Send/ }).first().click()
  expect((await answer).status()).toBe(401)
  await waitForIdle(page)
  const own = new URL(url('/')).origin
  const foreign = requests.map(request => new URL(request.url())).filter(({ protocol, origin }) => protocol.startsWith('http') && origin !== own)
  expect(requests.length).toBeGreaterThan(5)
  expect(foreign.map(String)).toEqual([])
})

test.each([
  { colorScheme: 'light', width: 1280 },
  { colorScheme: 'dark', width: 1280 },
  { colorScheme: 'light', width: 390 }
] as const)('no axe violations in $colorScheme mode at $width pixels', { timeout: 60_000 }, async ({ colorScheme, width }) => {
  const { page } = await openReference({ colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
  expect(await page.evaluate(() => document.body.classList.contains('dark-mode'))).toBe(colorScheme === 'dark')
  expect(await accessibilityProblems(page)).toEqual([])

  // An endpoint with a request body. Endpoints render when they come near the screen.
  await page.evaluate(() => (location.hash = 'tag/projects/POST/api/v1/projects'))
  await page.locator('.language-curl .hljs-attr').first().waitFor()
  expect(await accessibilityProblems(page)).toEqual([])
  if (width < 1024) return

  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox')
  await search.fill('card')
  await page.getByRole('option').first().waitFor()
  await expect.poll(() => search.getAttribute('aria-expanded')).toBe('true')
  expect(await accessibilityProblems(page)).toEqual([])
  await page.keyboard.press('Escape')
  await search.waitFor({ state: 'detached' })

  await page.getByRole('button', { name: /^Test Request/ }).first().click()
  await page.getByRole('button', { name: /^Send/ }).first().waitFor()
  expect(await accessibilityProblems(page)).toEqual([])
})

test('going back to Confetti leaves none of the reference styles behind', async () => {
  const { page } = await openReference()
  await page.getByRole('link', { name: 'Open Confetti' }).click()
  await page.waitForURL(/\/login/)
  expect(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--scalar-color-1'))).toBe('')
})
