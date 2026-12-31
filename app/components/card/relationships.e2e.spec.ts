import { describe, expect, test } from 'vitest'

import { resolveMainTypeId } from '#server/services/cards/card-type'
import { card } from '~~/server/database/schema/card'
import { project } from '~~/server/database/schema/project'
import { createDefaultSections } from '~~/server/services/projects/sections'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { box, seedCardPage } from '~~/test/helpers/card-page'
import { waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

let rows: CreatedRows = {}
let otherRows: CreatedRows = {}
registerCleanup(() => rows)
registerCleanup(() => otherRows)

describe('card relationships', async () => {
  await setupE2e()

  test('links across projects via the keyboard, marks blocked work and unlinks from the reverse side on mobile', { timeout: 60_000 }, async () => {
    const prefix = uniquePrefix()
    const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
    const otherPrefix = uniquePrefix()
    const [other] = await database.insert(project).values({ ownerId: rows.userId!, name: 'Party', prefix: otherPrefix }).returning()
    await syncProjectOwners(database)
    otherRows = { projectId: other!.id }
    await createDefaultSections(database, other!.id)
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Source', backlogSection: 'ready' },
      { projectId: other!.id, number: 1, rank: 1, title: 'Target', typeId: await resolveMainTypeId(database, other!.id, { kind: 'story' }), backlogSection: 'ready' }
    ])
    const visit = (path: string) => page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
    await visit(`/cards/${prefix}-1`)
    const links = page.locator('[data-card-links]')
    const add = page.getByRole('button', { name: 'Link a card' })
    await add.click()
    const search = page.getByRole('combobox', { name: 'Search cards in all projects' })
    await search.fill('Target')
    const result = page.getByRole('option', { name: /Target/ })
    await result.waitFor()
    const picker = links.getByRole('dialog', { name: 'Link a card' })
    expect((await box(picker)).width).toBeCloseTo((await box(links)).width, 0)
    expect(await result.locator('mark').textContent()).toBe('Target')
    await result.getByRole('img', { name: 'Story' }).waitFor()
    await result.getByText('Party', { exact: true }).waitFor()
    await expect.poll(() => search.isEnabled()).toBe(true)
    await search.press('Enter')
    await links.locator('a.card-ref .card-ref-status').waitFor()
    await links.getByText('Blocks', { exact: true }).filter({ visible: true }).waitFor()
    await links.locator(`a.card-ref[href*="${otherPrefix}-1"]`).waitFor()
    await links.getByText('Party', { exact: true }).filter({ visible: true }).waitFor()
    await waitForIdle(page)
    const target = new URL(`/api/v1/cards/${otherPrefix}-1`, page.url()).href
    expect((await page.request.patch(target, { data: { status: 'done' } })).status()).toBe(409)
    expect((await page.request.patch(target + '/position', {
      data: { status: 'in_progress', backlogSection: 'ready', beforeCardKey: null }
    })).status()).toBe(409)
    for (const view of ['board', 'backlog']) {
      await visit(`/projects/${other!.id}/${view}`)
      await page.getByTitle(`Blocked by ${prefix}-1`).waitFor()
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await visit(`/cards/${otherPrefix}-1`)
    const relation = links.getByText('Is blocked by').filter({ visible: true })
    await relation.waitFor()
    await links.getByText('Confetti', { exact: true }).filter({ visible: true }).waitFor()
    const firstLine = await box(relation)
    expect((await box(links.getByText('Source', { exact: true }).filter({ visible: true }))).y).toBeGreaterThan(firstLine.y + firstLine.height)
    await page.locator(`header a[data-card-ref="${prefix}-1"]`).waitFor()
    await page.locator('[data-status-button]').click()
    const done = page.getByRole('menuitemcheckbox', { name: 'Done' })
    await done.waitFor()
    expect(await done.isDisabled()).toBe(true)
    await page.keyboard.press('Escape')
    await done.waitFor({ state: 'hidden' })
    await add.click()
    await search.fill('Source')
    await page.getByRole('option', { name: /Source/ }).click()
    await page.getByRole('button', { name: `Link ${prefix}-1`, exact: true }).click()
    await page.getByText('This link would create a blocking cycle.', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await search.waitFor({ state: 'hidden' })
    await links.getByRole('button', { name: `Remove link: is blocked by ${prefix}-1` }).click()
    await waitForIdle(page)
    await relation.waitFor({ state: 'hidden' })
    await page.getByText(/removed the link to/).first().waitFor()
    await page.locator('[data-status-button]').click()
    await done.waitFor()
    expect(await done.isEnabled()).toBe(true)
    expect((await page.request.patch(target, { data: { status: 'done' } })).status()).toBe(200)
    await visit(`/cards/${prefix}-1`)
    await page.getByText(/removed the link to/).first().waitFor()
  })
})
