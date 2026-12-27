import { eq } from 'drizzle-orm'
import type { BrowserContextOptions } from 'playwright-core'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { connectedRepository } from '~~/server/database/schema/connected-repository'
import { projectMember } from '~~/server/database/schema/project-member'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage, waitForIdle } from '~~/test/helpers/page'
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
        repositoryId, id: `pr-${prefix}`, number: 7, url, title: `Work on ${prefix}-1`, description: '', branch: 'work', base: 'main', defaultBranch: 'main', state: 'open', head: 'one', fork: false, updatedAt: '2026-01-01T10:00:00Z'
      } } })
    })
    expect(response.ok).toBe(true)

    await expect.poll(() => line.count()).toBe(1)
    expect(await line.locator('[data-app-badge]').innerText()).toBe('App')
    const link = line.getByRole('link', { name: 'confetti#7' })
    expect(await link.getAttribute('href')).toBe(url)
  })

  /** Card 1, an epic with number 2, and a connected repository unless told otherwise. */
  async function openCard(number = 1, { connected = true, context }: { connected?: boolean, context?: BrowserContextOptions } = {}) {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage((rows) => {
      created = rows
    }, { prefix, context })
    await database.insert(card).values([{ projectId, number: 1, rank: 1, title: 'Link me' }, { projectId, number: 2, rank: 2, title: 'Party', type: 'epic' }])
    const repository = `repo-${prefix}`
    if (connected) await database.insert(connectedRepository).values({ connectorId: 'fixture', projectId, externalId: repository, name: 'example/confetti', url: 'https://fixture.example/confetti' })
    await page.goto(new URL(`/cards/${prefix}-${number}`, page.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(page)
    const report = (changes: object) => fetch(new URL('/api/connectors/fixture/webhook', page.url()), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fixture-signature': 'valid' },
      body: JSON.stringify({ answer: { pullRequest: {
        repositoryId: repository, id: `${repository}-7`, number: 7, url: `https://fixture.example/${repository}/pull/7`, title: 'Hang garlands', description: '', branch: 'work', base: 'main', defaultBranch: 'main', state: 'open', head: 'one', fork: false,
        updatedAt: '2026-01-02T10:00:00Z', ...changes
      } } })
    })
    return { page, projectId, prefix, section: page.locator('[data-card-pull-requests]'), report, address: (id: number) => `https://fixture.example/${repository}/pull/${id}` }
  }

  test('links a pasted pull request, follows it live and unlinks it', async () => {
    const { page, prefix, section, report, address } = await openCard()
    expect(await section.innerText()).toContain(`No pull requests yet. Name ${prefix}-1 in a branch or pull request title, or link one here.`)

    await section.getByRole('button', { name: 'Link pull request' }).click()
    const field = section.getByLabel('Pull request link')
    await expect.poll(() => field.evaluate(element => element === document.activeElement)).toBe(true)
    expect(await field.getAttribute('placeholder')).toBe('https://fixture.example/repository/pull/12')
    await field.fill('https://fixture.example/elsewhere/pull/7')
    await field.press('Enter')
    await expect.poll(() => section.getByRole('alert').innerText()).toBe('That repository isn’t connected to this project.')

    await field.fill(address(7))
    expect(await section.getByRole('alert').count()).toBe(0)
    await field.press('Enter')
    const link = section.getByRole('link', { name: 'Fetched 7' })
    await expect.poll(() => link.count()).toBe(1)
    expect(await link.getAttribute('href')).toBe(address(7))
    expect(await section.getByRole('listitem').innerText()).toMatch(/example\/confetti#7\s+Open/)
    expect(await field.count()).toBe(0)
    await expect.poll(() => page.locator('[data-activity-entry]', { hasText: 'confetti#7' }).count()).toBe(1)

    expect((await report({ state: 'closed' })).ok).toBe(true)
    await expect.poll(() => section.getByRole('listitem').innerText()).toMatch(/Hang garlands\s+example\/confetti#7\s+Closed without merging/)

    await section.getByRole('button', { name: 'Unlink example/confetti#7' }).click()
    await expect.poll(() => section.getByRole('listitem').count()).toBe(0)
    // Its key does not bring it back.
    expect((await report({ title: `${prefix}-1`, updatedAt: '2026-01-03T10:00:00Z' })).ok).toBe(true)
    await reloadPage(page)
    await expect.poll(() => section.innerText()).toContain('No pull requests yet.')
    expect(await section.getByRole('listitem').count()).toBe(0)
  })

  test('shows checks and review as they change, and none once closed', async () => {
    const { page, prefix, section, report } = await openCard()
    const row = section.getByRole('listitem')
    expect((await report({ title: `${prefix}-1` })).ok).toBe(true)
    await expect.poll(() => row.count()).toBe(1)
    await waitForIdle(page)
    expect(await row.innerText()).not.toMatch(/Checks|Approved|Changes requested/)

    // Nothing for the timeline changes here, so only the results themselves can tell the page.
    expect((await report({ title: `${prefix}-1`, checks: 'running', review: 'changes_requested' })).ok).toBe(true)
    await expect.poll(() => row.innerText()).toMatch(/Open\s+Checks running\s+Changes requested/)
    expect((await report({ title: `${prefix}-1`, checks: 'passing', review: 'approved' })).ok).toBe(true)
    await expect.poll(() => row.innerText()).toMatch(/Open\s+Checks passed\s+Approved/)

    expect((await report({ title: `${prefix}-1`, state: 'closed' })).ok).toBe(true)
    await expect.poll(() => row.innerText()).toContain('Closed without merging')
    expect(await row.innerText()).not.toMatch(/Checks|Approved/)
  })

  test('Escape closes the field and gives the focus back', async () => {
    const { section } = await openCard()
    const button = section.getByRole('button', { name: 'Link pull request' })
    await button.click()
    await section.getByLabel('Pull request link').press('Escape')
    await expect.poll(() => button.evaluate(element => element === document.activeElement)).toBe(true)
    expect(await section.getByLabel('Pull request link').count()).toBe(0)
  })

  test('an epic shows its pull requests, and a Viewer cannot change them', async () => {
    const { page, projectId, prefix, section, report } = await openCard(2)
    expect((await report({ title: `${prefix}-2` })).ok).toBe(true)
    await expect.poll(() => section.getByRole('listitem').count()).toBe(1)
    expect(await section.getByRole('button').count()).toBe(2)

    await database.update(projectMember).set({ role: 'viewer' }).where(eq(projectMember.projectId, projectId))
    await reloadPage(page)
    await expect.poll(() => section.getByRole('listitem').count()).toBe(1)
    expect(await section.getByRole('button').count()).toBe(0)
  })

  test('is not there without a connected repository, and marks links of a disconnected one', async () => {
    const { page, projectId, prefix, section, report } = await openCard(1, { connected: false })
    expect(await section.count()).toBe(0)

    await database.insert(connectedRepository).values({ connectorId: 'fixture', projectId, externalId: `repo-${prefix}`, name: 'example/confetti', url: 'https://fixture.example/confetti' })
    expect((await report({ title: `${prefix}-1` })).ok).toBe(true)
    await expect.poll(() => section.getByRole('listitem').count()).toBe(1)
    await database.update(connectedRepository).set({ disconnectedAt: new Date() }).where(eq(connectedRepository.projectId, projectId))
    await reloadPage(page)
    await expect.poll(() => section.getByRole('listitem').innerText()).toContain('Disconnected · no longer updated')
    expect(await section.getByRole('button', { name: 'Link pull request' }).count()).toBe(0)
  })

  test('a phone links through a sheet', async () => {
    const { page, section, address } = await openCard(1, { context: { viewport: { width: 390, height: 844 } } })
    const button = section.getByRole('button', { name: 'Link pull request' })
    expect(await button.innerText()).toBe('Link')
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await button.click()
    const sheet = page.getByRole('dialog', { name: 'Link pull request' })
    await sheet.getByLabel('Pull request link').fill(address(8))
    await sheet.getByRole('button', { name: 'Link', exact: true }).click()
    await expect.poll(() => section.getByRole('link', { name: 'Fetched 8' }).count()).toBe(1)
    await expect.poll(() => sheet.count()).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})
