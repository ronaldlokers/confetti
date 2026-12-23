import { url } from '@nuxt/test-utils/e2e'
import { eq, inArray } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'
import { type E2ePage as Page, waitForIdle } from '~~/test/helpers/page'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { cardAssignee } from '~~/server/database/schema/card-assignee'
import { projectAgent } from '~~/server/database/schema/project-agent'
import { projectMember } from '~~/server/database/schema/project-member'
import { addAgent } from '~~/server/services/projects/agents'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { createTestAccount } from '~~/test/fixtures/auth'
import { seedCardPage } from '~~/test/helpers/card-page'
import { uniquePrefix } from '~~/test/helpers/prefix'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// Registered after the shared cleanup, so it runs first: agents are kept by a restricting key and go before their project.
let extraUsers: string[] = []
afterEach(async () => {
  if (extraUsers.length) {
    await database.delete(cardAssignee).where(inArray(cardAssignee.userId, extraUsers))
    await database.delete(projectAgent).where(inArray(projectAgent.userId, extraUsers))
    await database.delete(user).where(inArray(user.id, extraUsers))
  }
  extraUsers = []
})

// CF-1 has Mila and Claude, CF-2 has all four, CF-3 nobody; the epic CF-4 has Mila and CF-5, its issue, has Claude; task CF-6 of CF-1 has Mila.
async function seed() {
  const { page, projectId } = await seedCardPage(created => (rows = created), { prefix })
  const [owner] = await database.select({ id: projectMember.userId }).from(projectMember).where(eq(projectMember.projectId, projectId))
  const accounts = [await createTestAccount({ name: 'Mila Bakker' }), await createTestAccount({ name: 'Sanne Visser' })]
  const people = await database.select({ id: user.id, name: user.name }).from(user).where(inArray(user.email, accounts.map(account => account.email)))
  extraUsers = people.map(person => person.id)
  await database.insert(projectMember).values(people.map(person => ({ projectId, userId: person.id, role: 'member' as const })))
  const { agent } = (await addAgent(database, owner!.id, projectId, { name: 'Claude', role: 'member', expiresInDays: 30 }))!
  extraUsers.push(agent.userId)
  const mila = people.find(person => person.name === 'Mila Bakker')!.id
  const sanne = people.find(person => person.name === 'Sanne Visser')!.id

  const [epic] = await database.insert(card).values({ projectId, number: 4, rank: 4, title: 'Assigned epic', type: 'epic' }).returning({ id: card.id })
  const cards = await database.insert(card).values([
    ...[1, 2, 3].map(number => ({ projectId, number, rank: number, title: `Card ${number}`, backlogSection: 'ready' })),
    { projectId, number: 5, rank: 5, title: 'Epic issue', backlogSection: 'ready', epicId: epic!.id }
  ]).returning({ id: card.id, number: card.number })
  const cardId = (number: number) => cards.find(row => row.number === number)!.id
  const [task] = await database.insert(card).values({
    projectId, number: 6, rank: 6, title: 'A task', type: 'task', parentCardId: cardId(1), backlogSection: 'ready'
  }).returning({ id: card.id })
  // A statement gives every row the same time, so each assignment gets its own: the stack follows first assigned first.
  let tick = 0
  const assign = (id: string, ...userIds: string[]) => userIds.map(userId => ({ projectId, cardId: id, userId, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)) }))
  await database.insert(cardAssignee).values([
    ...assign(cardId(1), mila, agent.userId),
    ...assign(cardId(2), owner!.id, mila, sanne, agent.userId),
    ...assign(epic!.id, mila),
    ...assign(cardId(5), agent.userId),
    ...assign(task!.id, mila)
  ])
  await page.setViewportSize({ width: 1280, height: 900 })
  return { page, projectId }
}

const stack = (page: Page, scope: string) => page.locator(`${scope} [data-assignee-stack]`)
// null when there is no stack, so a missing one fails the assertion instead of timing out.
const label = (page: Page, scope: string) => stack(page, scope).evaluateAll(els => els[0]?.getAttribute('aria-label') ?? null)
const titles = (page: Page, scope: string) => stack(page, scope).locator('[title]').evaluateAll(els => els.map(el => el.getAttribute('title')))

describe('assignees on lists', { timeout: 120_000 }, async () => {
  await setupE2e()

  test('show as avatars on board cards, backlog rows, epics, epic issues and tasks, and nothing when nobody is assigned', async () => {
    const { page, projectId } = await seed()
    const open = async (path: string) => {
      await page.goto(url(`/projects/${projectId}/${path}`), { waitUntil: 'hydration' })
    }

    await open('board')
    const board = (number: number) => `[data-board-card="${prefix}-${number}"]`
    await page.locator(board(1)).waitFor()
    // Up to three avatars, an agent with its robot; four or more fold into two and +N.
    expect(await label(page, board(1))).toBe('Assigned to Mila Bakker and Claude')
    expect(await titles(page, board(1))).toEqual(['Mila Bakker', 'Claude (agent)'])
    expect(await label(page, board(2))).toBe('Assigned to Project Owner, Mila Bakker and 2 more')
    expect(await titles(page, board(2))).toEqual(['Project Owner', 'Mila Bakker', 'Sanne Visser, Claude (agent)'])
    expect(await stack(page, board(2)).innerText()).toContain('+2')
    expect(await stack(page, board(3)).count()).toBe(0)

    await open('backlog')
    const row = (number: number) => `[data-card-row="${prefix}-${number}"]`
    await page.locator(row(1)).waitFor()
    expect(await label(page, `tr:has(${row(1)})`)).toBe('Assigned to Mila Bakker and Claude')
    expect(await label(page, `tr:has(${row(2)})`)).toBe('Assigned to Project Owner, Mila Bakker and 2 more')
    expect(await stack(page, `tr:has(${row(3)})`).count()).toBe(0)

    await open('epics')
    const epic = `[data-epic="${prefix}-4"]`
    await page.locator(epic).waitFor()
    expect(await label(page, epic)).toBe('Assigned to Mila Bakker')
    await page.locator(`${epic} button[aria-expanded]`).click()
    await expect.poll(() => stack(page, `${epic} [data-epic-panel]`).count()).toBe(1)
    expect(await label(page, `${epic} [data-epic-panel]`)).toBe('Assigned to Claude')

    await page.goto(url(`/cards/${prefix}-1`), { waitUntil: 'hydration' })
    await page.locator('[data-card-tasks]').waitFor()
    expect(await label(page, '[data-card-tasks]')).toBe('Assigned to Mila Bakker')
  })

  test('follow an assignment made in the card panel without a reload', async () => {
    const { page, projectId } = await seed()
    await page.goto(url(`/projects/${projectId}/backlog`), { waitUntil: 'hydration' })
    const row = `tr:has([data-card-row="${prefix}-3"])`
    await page.locator(row).waitFor()
    expect(await stack(page, row).count()).toBe(0)

    await page.locator(`[data-card-row="${prefix}-3"]`).click()
    await page.getByRole('button', { name: /Change assignees/ }).click()
    await page.getByRole('option', { name: /Sanne Visser/ }).click()
    await waitForIdle(page)
    await expect.poll(() => label(page, row)).toBe('Assigned to Sanne Visser')
    await page.getByRole('option', { name: /Sanne Visser/ }).click()
    await waitForIdle(page)
    await expect.poll(() => stack(page, row).count()).toBe(0)
  })
})
