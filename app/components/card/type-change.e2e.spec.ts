import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let created: CreatedRows = { projectId: undefined, userId: undefined, email: undefined }
registerCleanup(() => {
  const rows = created
  created = { projectId: undefined, userId: undefined, email: undefined }
  return rows
})

describe('changing a card type', async () => {
  await setupE2e()

  async function seed(viewport?: { width: number, height: number }) {
    const { page, projectId } = await seedCardPage(rows => (created = rows), { prefix })
    if (viewport) await page.setViewportSize(viewport)
    const [parent, issue] = await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Parent issue' },
      { projectId, number: 2, rank: 2, title: 'Moving issue', estimate: 3 }
    ]).returning({ id: card.id })
    await page.goto(new URL(`/cards/${prefix}-2`, page.url()).href, { waitUntil: 'hydration' })
    const read = async () => (await database.select().from(card).where(and(eq(card.projectId, projectId), eq(card.number, 2))))[0]!
    const trigger = page.locator('[data-type-trigger]')
    const choose = async (name: string) => {
      await expect.poll(() => trigger.isEnabled()).toBe(true)
      await trigger.click()
      await page.getByRole('menuitemcheckbox', { name, exact: true }).click()
    }
    return { page, trigger, choose, read, parentId: parent!.id, issueId: issue!.id }
  }

  test('applies a type of the same level at once and asks before a change of level', { timeout: 60_000 }, async () => {
    const { page, trigger, choose, read, parentId } = await seed()
    const dialog = page.getByRole('dialog')

    await choose('Bug')
    await expect.poll(() => trigger.innerText()).toBe('Bug')
    await waitForIdle(page)
    expect(await dialog.count()).toBe(0)

    await choose('Task')
    await expect.poll(() => dialog.innerText()).toContain(`Change ${prefix}-2 to Task?`)
    expect(await dialog.locator('[data-type-cleared]').innerText()).toContain('the estimate (3 pts)')
    const submit = dialog.getByRole('button', { name: 'Change type' })
    expect(await submit.isDisabled()).toBe(true)
    await dialog.locator('[data-type-parent]').click()
    await page.getByRole('option', { name: `${prefix}-1 Parent issue` }).click()
    await submit.click()

    await expect.poll(() => trigger.innerText()).toBe('Task')
    await waitForIdle(page)
    expect(await dialog.count()).toBe(0)
    expect(await read()).toMatchObject({ type: 'task', parentCardId: parentId, estimate: null })
    await expect.poll(() => page.getByText('changed the type of this task from Bug to Task').count()).toBeGreaterThan(0)
  })

  test('says why an issue with tasks cannot change level, on a phone', { timeout: 60_000 }, async () => {
    const { page, choose, read, issueId } = await seed({ width: 390, height: 844 })
    const { projectId } = await read()
    await database.insert(card).values({ projectId, number: 3, rank: 3, title: 'Step', type: 'task', parentCardId: issueId })
    await page.goto(page.url(), { waitUntil: 'hydration' })
    await page.getByText('Step', { exact: true }).first().waitFor()

    await choose('Epic')

    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.getByRole('alert').innerText()).toBe('Move or delete its task first.')
    expect(await dialog.getByRole('button', { name: 'Change type' }).isDisabled()).toBe(true)
  })
})
