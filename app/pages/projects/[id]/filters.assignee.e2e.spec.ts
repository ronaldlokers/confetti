import { afterEach, describe, expect, test } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { cardAssignee } from '~~/server/database/schema/card-assignee'
import { projectMember } from '~~/server/database/schema/project-member'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { setupE2e } from '~~/test/e2e'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { seedCardPage } from '~~/test/helpers/card-page'
import { type E2ePage as Page, openPage, reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// Registered after the shared cleanup, so it runs first: the extra people's assignments and memberships go before them.
let extraUsers: string[] = []
afterEach(async () => {
  if (extraUsers.length) {
    await database.delete(cardAssignee).where(inArray(cardAssignee.userId, extraUsers))
    await database.delete(projectMember).where(inArray(projectMember.userId, extraUsers))
    await database.delete(user).where(inArray(user.id, extraUsers))
  }
  extraUsers = []
})

// Ready: CF-1 (owner), CF-2 (Mila), CF-3 (nobody), CF-4 (owner and Mila). Pieter is a Member on no card, Sanne a Viewer.
async function seed() {
  const { page, projectId } = await seedCardPage(tracked => (rows = tracked), { prefix })
  const [owner] = await database.select({ id: projectMember.userId }).from(projectMember).where(eq(projectMember.projectId, projectId))
  const mila = await createTestAccount({ name: 'Mila Bakker' })
  const pieter = await createTestAccount({ name: 'Pieter Jansen' })
  const sanne = await createTestAccount({ name: 'Sanne Visser' })
  const found = await database.select({ id: user.id, email: user.email }).from(user).where(inArray(user.email, [mila.email, pieter.email, sanne.email]))
  const idOf = (account: { email: string }) => found.find(person => person.email === account.email)!.id
  const [milaId, pieterId, sanneId] = [idOf(mila), idOf(pieter), idOf(sanne)]
  extraUsers = [milaId, pieterId, sanneId]
  await database.insert(projectMember).values([
    { projectId, userId: milaId, role: 'member' },
    { projectId, userId: pieterId, role: 'member' },
    { projectId, userId: sanneId, role: 'viewer' }
  ])
  const cards = await database.insert(card).values([1, 2, 3, 4].map(number => ({
    projectId, number, rank: number, title: `Card ${number}`, backlogSection: 'ready'
  }))).returning({ id: card.id })
  await database.insert(cardAssignee).values([
    { projectId, cardId: cards[0]!.id, userId: owner!.id },
    { projectId, cardId: cards[1]!.id, userId: milaId },
    { projectId, cardId: cards[3]!.id, userId: owner!.id },
    { projectId, cardId: cards[3]!.id, userId: milaId }
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  const open = async (on: Page, path: string) => {
    await on.goto(new URL(`/projects/${projectId}/${path}`, on.url()).href, { waitUntil: 'hydration' })
    await waitForIdle(on)
  }
  return { page, open, milaId, sanne }
}

const keys = (numbers: number[]) => numbers.map(number => `${prefix}-${number}`)
const backlogKeys = (page: Page) => page.locator('[data-card-row]').evaluateAll(found => found.map(row => row.getAttribute('data-card-row')))
const boardKeys = (page: Page) => page.locator('[data-board-card]').evaluateAll(found => found.map(item => item.getAttribute('data-board-card')))
const params = (page: Page) => new URL(page.url()).searchParams.getAll('assignee')
const chips = (page: Page) => page.locator('[data-filter-chip]').evaluateAll(found => found.map(chip => chip.getAttribute('data-filter-chip')))
const options = (page: Page) => page.locator('[data-assignee-filter-option]:visible')
  .evaluateAll(found => found.map(option => option.getAttribute('data-assignee-filter-option')))

describe('filter cards by assignee', { timeout: 90_000 }, async () => {
  await setupE2e()

  test('on the backlog: Unassigned, Me and people combine, in the URL, until cleared', async () => {
    const { page, open, milaId } = await seed()
    await open(page, 'backlog')

    await page.locator('[data-label-filter]').click()
    await page.locator('[data-assignee-filter]').click()
    // The Members come from the project, also one on no card.
    await expect.poll(() => options(page)).toEqual(['unassigned', 'me', 'Mila Bakker', 'Pieter Jansen'])
    await page.locator('[data-assignee-filter-option="unassigned"]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([3]))
    await page.locator('[data-assignee-filter-option="me"]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 3, 4]))
    expect(params(page)).toEqual(['unassigned', 'me'])
    expect(await page.locator('[data-assignee-filter]').innerText()).toContain('Unassigned, Me')

    await page.locator('[data-assignee-filter-search]').fill('mil')
    await expect.poll(() => options(page)).toEqual(['Mila Bakker'])
    await page.locator('[data-assignee-filter-option="Mila Bakker"]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2, 3, 4]))
    expect(params(page)).toEqual(['unassigned', 'me', milaId])

    await reloadPage(page)
    expect(await backlogKeys(page)).toEqual(keys([1, 2, 3, 4]))
    await expect.poll(() => chips(page)).toEqual(['Unassigned', 'Me', 'Mila Bakker'])
    expect(await page.locator('[data-label-filter-count]').innerText()).toBe('3')

    await page.getByRole('button', { name: 'Remove assignee filter Unassigned' }).click()
    await page.getByRole('button', { name: 'Remove assignee filter Me' }).click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([2, 4]))

    await page.locator('[data-filter-clear]').click()
    await expect.poll(() => backlogKeys(page)).toEqual(keys([1, 2, 3, 4]))
    expect(params(page)).toEqual([])
  })

  test('on the board, for a Viewer: Me is the Viewer, and the people come from the cards alone', async () => {
    const { open, sanne } = await seed()
    const viewerPage = await openPage('/login')
    await loginTestAccount(viewerPage, sanne)
    await viewerPage.setViewportSize({ width: 1280, height: 900 })

    await open(viewerPage, 'board?assignee=me')
    expect(await boardKeys(viewerPage)).toEqual([])

    await viewerPage.locator('[data-label-filter]').click()
    await viewerPage.locator('[data-assignee-filter]').click()
    await expect.poll(() => options(viewerPage)).toEqual(['unassigned', 'me', 'Project Owner', 'Mila Bakker'])
    await viewerPage.locator('[data-assignee-filter-option="me"]').click()
    await viewerPage.locator('[data-assignee-filter-option="Mila Bakker"]').click()
    await expect.poll(() => boardKeys(viewerPage)).toEqual(keys([2, 4]))
  })
})
