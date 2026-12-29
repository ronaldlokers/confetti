import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import type { E2ePage as Page } from '~~/test/helpers/page'
import { describe, expect, test } from 'vitest'

import { card } from '~~/server/database/schema/card'
import { section } from '~~/server/database/schema/section'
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

async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  await database.insert(card).values([
    { projectId, number: 1, rank: 1, title: 'In ready', backlogSection: 'ready' },
    { projectId, number: 2, rank: 2, title: 'First in inbox', backlogSection: 'inbox' },
    { projectId, number: 3, rank: 3, title: 'Second in inbox', backlogSection: 'inbox' }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, `/projects/${projectId}/backlog`)
  await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])
  return { page, projectId }
}

async function open(page: Page, path: string) {
  await page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
}

const headings = (page: Page) => page.locator('[data-backlog-list] [data-backlog-section] [data-section-title]').allTextContents()
  .then(texts => texts.map(text => text.trim()))
const storedSections = async (projectId: string) =>
  (await database.select({ key: section.key, name: section.name, position: section.position }).from(section)
    .where(eq(section.projectId, projectId)).orderBy(section.position))
const focusedIs = (page: Page, selector: string) => page.evaluate(selector => document.activeElement?.matches(selector) ?? false, selector)

describe('adding and renaming backlog sections', async () => {
  await setupE2e()

  test('adds an empty section above Inbox by keyboard and returns focus to the button', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    expect(await headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])

    await page.locator('[data-add-section]').focus()
    await page.keyboard.press('Enter')
    const input = page.getByRole('dialog').getByLabel('Name')
    await expect.poll(() => focusedIs(page, '[data-section-name-input]')).toBe(true)

    // Blank: shows the problem, saves nothing, keeps the dialog.
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByRole('dialog').getByText('Enter a name.').count()).toBe(1)
    expect((await storedSections(projectId)).length).toBe(3)

    // Escape cancels and gives focus back to the button.
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await expect.poll(() => focusedIs(page, '[data-add-section]')).toBe(true)
    expect((await storedSections(projectId)).length).toBe(3)

    await page.keyboard.press('Enter')
    await expect.poll(() => focusedIs(page, '[data-section-name-input]')).toBe(true)
    await input.fill('  Sprint 13  ')
    await page.keyboard.press('Enter')

    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Sprint 13', 'Inbox'])
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await expect.poll(() => focusedIs(page, '[data-add-section]')).toBe(true)
    const stored = await storedSections(projectId)
    expect(stored.map(item => [item.name, item.position])).toEqual([['Ready', 0], ['Refined', 1], ['Sprint 13', 2], ['Inbox', 3]])
    const added = stored[2]!
    expect(added.key).toMatch(/^[0-9a-f-]{36}$/)
    const body = page.locator(`[data-backlog-section="${added.key}"]`)
    expect(await body.locator('[data-card-row]').count()).toBe(0)
    expect(await body.locator('[data-section-empty]').textContent()).toContain('Sprint 13 is empty')

    // Survives a reload; names may repeat.
    await open(page, `/projects/${projectId}/backlog`)
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Sprint 13', 'Inbox'])
    await page.locator('[data-add-section]').click()
    await page.getByRole('dialog').getByLabel('Name').fill('Sprint 13')
    await page.keyboard.press('Enter')
    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Sprint 13', 'Sprint 13', 'Inbox'])
  })

  test('rejects a name over 50 characters in the dialog', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()

    await page.locator('[data-add-section]').click()
    await page.getByRole('dialog').getByLabel('Name').fill('a'.repeat(51))
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByRole('dialog').getByText('Use no more than 50 characters.').count()).toBe(1)
    expect((await storedSections(projectId)).length).toBe(3)
  })

  test('renames Inbox by keyboard; its cards, order and key stay, and the new name shows on the card page', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()
    const inboxCards = () => page.locator('[data-backlog-section="inbox"] [data-card-row]')
      .evaluateAll(items => items.map(item => item.getAttribute('data-card-row')))
    await expect.poll(inboxCards).toEqual([`${prefix}-2`, `${prefix}-3`])

    await page.locator('[data-section-actions="inbox"]').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: 'Rename section' }).waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => focusedIs(page, '[data-section-rename] input')).toBe(true)
    expect(await page.locator('[data-section-rename] input').inputValue()).toBe('Inbox')

    // Blank: shows the problem and saves nothing.
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await expect.poll(() => page.locator('[data-section-rename]').getByText('Enter a name.').count()).toBe(1)
    expect((await storedSections(projectId)).map(item => item.name)).toEqual(['Ready', 'Refined', 'Inbox'])

    // Escape cancels, keeps the old name and returns focus to the actions button.
    await page.keyboard.press('Escape')
    await expect.poll(() => page.locator('[data-section-rename]').count()).toBe(0)
    await expect.poll(() => focusedIs(page, '[data-section-actions="inbox"]')).toBe(true)
    expect(await headings(page)).toEqual(['Ready', 'Refined', 'Inbox'])

    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: 'Rename section' }).waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => focusedIs(page, '[data-section-rename] input')).toBe(true)
    await page.locator('[data-section-rename] input').pressSequentially('Triage')
    await page.keyboard.press('Enter')

    await expect.poll(() => headings(page)).toEqual(['Ready', 'Refined', 'Triage'])
    await expect.poll(() => focusedIs(page, '[data-section-actions="inbox"]')).toBe(true)
    await expect.poll(inboxCards).toEqual([`${prefix}-2`, `${prefix}-3`])
    expect(await storedSections(projectId)).toEqual([
      { key: 'ready', name: 'Ready', position: 0 },
      { key: 'refined', name: 'Refined', position: 1 },
      { key: 'inbox', name: 'Triage', position: 2 }
    ])
    const cards = await database.select({ number: card.number, section: card.backlogSection }).from(card).where(eq(card.projectId, projectId))
    expect(cards.toSorted((a, b) => a.number - b.number)).toEqual([
      { number: 1, section: 'ready' }, { number: 2, section: 'inbox' }, { number: 3, section: 'inbox' }
    ])

    await open(page, `/cards/${prefix}-2`)
    await page.locator('[data-card-fields]').getByRole('button', { name: `Change the backlog section of ${prefix}-2` }).click()
    await expect.poll(() => page.getByRole('menuitemcheckbox').allTextContents()).toEqual(['Ready', 'Refined', 'Triage'])
  })

  test('shows both actions on the overview timeline', { timeout: 60_000 }, async () => {
    const { page, projectId } = await seed()

    const added = await page.evaluate(async (id) => {
      const send = async (url: string, method: string, body: unknown) => {
        const response = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        return { status: response.status, body: await response.json().catch(() => undefined) }
      }
      return {
        created: await send(`/api/v1/projects/${id}/sections`, 'POST', { name: 'Sprint 13' }),
        blank: await send(`/api/v1/projects/${id}/sections`, 'POST', { name: '   ' }),
        renamed: await send(`/api/v1/projects/${id}/sections/inbox`, 'PATCH', { name: 'Triage' }),
        tooLong: await send(`/api/v1/projects/${id}/sections/inbox`, 'PATCH', { name: 'a'.repeat(51) }),
        missing: await send(`/api/v1/projects/${id}/sections/nope`, 'PATCH', { name: 'Triage' })
      }
    }, projectId)

    expect(added.created.status).toBe(201)
    expect(added.created.body).toMatchObject({ name: 'Sprint 13', position: 2 })
    expect(added.renamed).toEqual({ status: 200, body: { key: 'inbox', name: 'Triage', position: 3, type: 'list', sprintState: null, startDate: null, endDate: null } })
    expect([added.blank.status, added.tooLong.status, added.missing.status]).toEqual([400, 400, 404])

    await open(page, `/projects/${projectId}`)
    const text = () => page.locator('[data-project-timeline]').innerText().then(value => value.replace(/\s+/g, ' '))
    await expect.poll(text).toContain('added the section Sprint 13')
    expect(await text()).toContain('renamed the section Inbox to Triage')
  })
})
