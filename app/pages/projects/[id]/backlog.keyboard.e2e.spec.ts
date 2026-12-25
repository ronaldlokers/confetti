import { setupE2e, settle } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { openBacklogPage } from '~~/test/helpers/backlog-page'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage, reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

let projectId: string | undefined
let userId: string | undefined
let email: string | undefined

const track = (rows: CreatedRows) => {
  projectId = rows.projectId
  userId = rows.userId
  email = rows.email
}

registerCleanup(() => {
  const rows = { projectId, userId, email }
  projectId = undefined
  userId = undefined
  email = undefined
  return rows
})

describe('backlog keyboard', async () => {
  await setupE2e()

  const openBacklog = (sections: Array<[string]>) => openBacklogPage(sections, track, prefix)

  test('reorders a card from its row handle with the arrow keys and has no row menu', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, createdProject!.id)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'First ready', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Second ready', backlogSection: 'ready' },
      { projectId, number: 3, rank: 3, title: 'Third ready', backlogSection: 'ready' }
    ])
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    const ready = page.locator('[data-backlog-section="ready"]')
    const order = () => ready.locator('[data-card-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])
    expect(await page.getByRole('button', { name: /^(Move|More actions)/ }).count()).toBe(0)

    const handle = ready.getByRole('button', { name: `Reorder ${prefix}-2` })
    expect(await handle.evaluate(el => el.tagName)).toBe('BUTTON')
    expect(await handle.getAttribute('aria-describedby')).toBe('backlog-reorder-hint')
    expect(await page.locator('#backlog-reorder-hint').textContent()).toContain('Space or Enter to pick up')
    await handle.click()
    await settle(page)
    expect(new URL(page.url()).searchParams.has('card')).toBe(false)
    expect(await page.getByRole('dialog').count()).toBe(0)

    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(`${request.method()} ${request.url()}`)
    })
    const hint = page.locator('[data-keyboard-hint]')
    const focusedLabel = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))

    // Arrows do nothing until the handle is picked up.
    await handle.focus()
    await page.keyboard.press('ArrowDown')
    await settle(page)
    expect(await order()).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])
    expect(await hint.count()).toBe(0)

    await page.keyboard.press('Space')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe(`Moving ${prefix}-2 in Ready, position 2 of 3.`)
    const live = page.locator('[role="status"]:has([data-keyboard-hint])')
    expect(await live.getAttribute('aria-live')).toBe('assertive')
    expect(await hint.textContent()).toMatch(/to move\s*·\s*Enter\s*to drop\s*·\s*Esc\s*to cancel/)
    expect(await ready.locator(`tr:has([data-card-row="${prefix}-2"])`).getAttribute('style')).toContain('--cf-tint')

    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-3`, `${prefix}-2`])
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe(`Moving ${prefix}-2 in Ready, position 3 of 3.`)
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-1`, `${prefix}-3`])
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe(`Moving ${prefix}-2 in Ready, position 1 of 3.`)
    await expect.poll(focusedLabel).toBe(`Reorder ${prefix}-2`)
    await settle(page)
    expect(writes).toEqual([])

    const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/position'))
    await page.keyboard.press('Enter')
    await expect.poll(() => writes.filter(write => write.startsWith('PATCH ') && write.includes('/position')).length).toBe(1)
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe(`${prefix}-2 moved to Ready, position 1 of 3.`)
    expect(await hint.locator('kbd').count()).toBe(0)
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-1`, `${prefix}-3`])
    await expect.poll(focusedLabel).toBe(`Reorder ${prefix}-2`)
    await saved
    await settle(page)
    expect(writes.filter(write => write.startsWith('PATCH ') && write.includes('/position'))).toHaveLength(1)
    await expect.poll(() => hint.count(), { timeout: 8000 }).toBe(0)

    await reloadPage(page)
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-1`, `${prefix}-3`])
  })

  test('cancels a keyboard row move with Escape or by leaving the handle without any request', { timeout: 60_000 }, async () => {
    const page = await openBacklog([['ready'], ['ready'], ['ready']])
    const ready = page.locator('[data-backlog-section="ready"]')
    const order = () => ready.locator('[data-card-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    const hint = page.locator('[data-keyboard-hint]')
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.url().includes('/api/')) writes.push(request.url())
    })
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])

    await ready.getByRole('button', { name: `Reorder ${prefix}-1` }).focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-3`, `${prefix}-1`])
    await page.keyboard.press('Escape')
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Move cancelled.')
    expect(await hint.locator('kbd').count()).toBe(0)
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(`Reorder ${prefix}-1`)
    // A second Escape must not move anything: the move is over.
    await page.keyboard.press('ArrowDown')
    await settle(page)
    expect(await order()).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])

    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-1`, `${prefix}-3`])
    await ready.getByRole('button', { name: `Reorder ${prefix}-3` }).focus()
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])
    await expect.poll(() => hint.count()).toBe(0)
    expect(writes).toEqual([])
  })

  test('moves a card across section boundaries with the keyboard in one request', { timeout: 60_000 }, async () => {
    const page = await openBacklog([['ready'], ['ready'], ['refined'], ['inbox']])
    const section = (name: string) => page.locator(`[data-backlog-section="${name}"] [data-card-row]`)
      .evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    const hint = page.locator('[data-keyboard-hint]')
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().includes('/api/')) writes.push(request.url())
    })
    await expect.poll(() => section('refined')).toEqual([`${prefix}-3`])

    await page.getByRole('button', { name: `Reorder ${prefix}-2` }).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe(`Moving ${prefix}-2 in Refined, position 1 of 2.`)
    await expect.poll(() => section('refined')).toEqual([`${prefix}-2`, `${prefix}-3`])
    await expect.poll(() => section('ready')).toEqual([`${prefix}-1`])
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe(`Moving ${prefix}-2 in Inbox, position 1 of 2.`)
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(`Reorder ${prefix}-2`)
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe(`Moving ${prefix}-2 in Refined, position 2 of 2.`)
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe(`Moving ${prefix}-2 in Refined, position 1 of 2.`)
    await settle(page)
    expect(writes).toEqual([])

    const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/api/'))
    await page.keyboard.press('Enter')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe(`${prefix}-2 moved to Refined, position 1 of 2.`)
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(`Reorder ${prefix}-2`)
    await expect.poll(() => writes.length).toBe(1)
    await saved
    await settle(page)
    expect(writes).toHaveLength(1)

    await reloadPage(page)
    await expect.poll(() => section('ready')).toEqual([`${prefix}-1`])
    await expect.poll(() => section('refined')).toEqual([`${prefix}-2`, `${prefix}-3`])
    await expect.poll(() => section('inbox')).toEqual([`${prefix}-4`])
  })

  test('picks up a section boundary with the keyboard, previews the cards and drops or cancels', { timeout: 60_000 }, async () => {
    const page = await openBacklog([['ready'], ['refined'], ['refined'], ['inbox']])
    const section = (name: string) => page.locator(`[data-backlog-section="${name}"] [data-card-row]`)
      .evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    const hint = page.locator('[data-keyboard-hint]')
    const counts = page.locator('[data-boundary-count]')
    const boundary = page.locator('[data-backlog-boundary="ready-refined"]')
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().includes('/api/')) writes.push(request.url())
    })
    await expect.poll(() => section('refined')).toEqual([`${prefix}-2`, `${prefix}-3`])
    expect(await boundary.getAttribute('aria-describedby')).toBe('backlog-boundary-hint')

    await boundary.focus()
    await page.keyboard.press('Space')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving boundary between Ready and Refined.')
    expect(await page.locator('[role="status"]:has([data-keyboard-hint])').getAttribute('aria-live')).toBe('assertive')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving boundary — 1 card from Refined to Ready.')
    await expect.poll(() => counts.allTextContents()).toEqual(['Move 1 card to Ready'])
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving boundary — 2 cards from Refined to Ready.')
    await expect.poll(() => counts.allTextContents()).toEqual(['Move 2 cards to Ready'])
    // Only the neighbouring section's cards can cross, so a third step stays put.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Moving boundary — 1 card from Ready to Refined.')
    await expect.poll(() => counts.allTextContents()).toEqual(['Move 1 card to Refined'])
    await settle(page)
    expect(writes).toEqual([])
    expect(await section('ready')).toEqual([`${prefix}-1`])

    await page.keyboard.press('Escape')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Move cancelled.')
    await expect.poll(() => counts.count()).toBe(0)
    expect(await boundary.evaluate(el => document.activeElement === el)).toBe(true)

    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => counts.count()).toBe(1)
    await page.locator('[data-backlog-boundary="refined-inbox"]').focus()
    await expect.poll(() => counts.count()).toBe(0)
    await expect.poll(() => hint.count()).toBe(0)
    expect(writes).toEqual([])

    await boundary.focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/api/'))
    await page.keyboard.press('Enter')
    await expect.poll(() => hint.locator('strong').textContent({ timeout: 500 }).catch(() => null)).toBe('Boundary moved — 2 cards from Refined to Ready.')
    await expect.poll(() => section('ready')).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])
    await expect.poll(() => writes.length).toBe(1)
    await saved
    await settle(page)
    expect(writes).toHaveLength(1)
    expect(await boundary.evaluate(el => document.activeElement === el)).toBe(true)

    await reloadPage(page)
    await expect.poll(() => section('ready')).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`])
    await expect.poll(() => section('refined')).toEqual([])
  })

  test('moves a card to the top, up, down and bottom of its section from the card panel', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix })
      .returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, createdProject!.id)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'First ready', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Second ready', backlogSection: 'ready' },
      { projectId, number: 3, rank: 3, title: 'Third ready', backlogSection: 'ready' }
    ])
    await database.insert(card).values({ projectId, number: 4, rank: 4, title: 'Fourth ready', backlogSection: 'ready' })
    await page.setViewportSize({ width: 1200, height: 900 })
    await page.goto(new URL(`/projects/${projectId}/backlog?card=${prefix}-2`, page.url()).href, { waitUntil: 'hydration' })
    const dialog = page.getByRole('dialog')
    const ready = page.locator('[data-backlog-section="ready"]')
    const order = () => ready.locator('[data-card-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-card-row')))
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`, `${prefix}-4`])
    const move = dialog.getByRole('button', { name: `Move ${prefix}-2` })
    await move.click()
    await page.getByRole('menuitem', { name: 'Move to top' }).click()
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-1`, `${prefix}-3`, `${prefix}-4`])

    await move.click()
    expect(await page.getByRole('menuitem', { name: 'Move to top' }).getAttribute('aria-disabled')).toBe('true')
    expect(await page.getByRole('menuitem', { name: 'Move up' }).getAttribute('aria-disabled')).toBe('true')
    await page.getByRole('menuitem', { name: 'Move down' }).click()
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-2`, `${prefix}-3`, `${prefix}-4`])

    await move.click()
    await page.getByRole('menuitem', { name: 'Move to bottom' }).click()
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-3`, `${prefix}-4`, `${prefix}-2`])

    await move.click()
    expect(await page.getByRole('menuitem', { name: 'Move to bottom' }).getAttribute('aria-disabled')).toBe('true')
    expect(await page.getByRole('menuitem', { name: 'Move down' }).getAttribute('aria-disabled')).toBe('true')
    await page.getByRole('menuitem', { name: 'Move up' }).click()
    await expect.poll(order).toEqual([`${prefix}-1`, `${prefix}-3`, `${prefix}-2`, `${prefix}-4`])
    await move.click()
    await page.getByRole('menuitem', { name: 'Move to top' }).click()
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-1`, `${prefix}-3`, `${prefix}-4`])

    await reloadPage(page)
    await expect.poll(order).toEqual([`${prefix}-2`, `${prefix}-1`, `${prefix}-3`, `${prefix}-4`])
  })
})
