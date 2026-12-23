import { url } from '@nuxt/test-utils/e2e'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { cardAssignee } from '~~/server/database/schema/card-assignee'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { projectAgent } from '~~/server/database/schema/project-agent'
import { projectMember } from '~~/server/database/schema/project-member'
import { updateCard } from '~~/server/services/cards/update-card'
import { addAgent } from '~~/server/services/projects/agents'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { seedCardPage } from '~~/test/helpers/card-page'
import { openPage, reloadPage, waitForIdle } from '~~/test/helpers/page'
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
    // Events by an agent keep it from being deleted; domain events are append-only, hence the replica role.
    await database.transaction(async (transaction) => {
      await transaction.execute(sql`set local session_replication_role = replica`)
      await transaction.delete(domainEvent).where(inArray(domainEvent.actorId, extraUsers))
    })
    await database.delete(cardAssignee).where(inArray(cardAssignee.userId, extraUsers))
    await database.delete(projectAgent).where(inArray(projectAgent.userId, extraUsers))
    await database.delete(user).where(inArray(user.id, extraUsers))
  }
  extraUsers = []
})

describe('assignees on a card', { timeout: 120000 }, async () => {
  await setupE2e()

  test('are picked from people and agents, and a Viewer or an archived card only reads them', async () => {
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix })
    const [owner] = await database.select({ id: projectMember.userId }).from(projectMember).where(eq(projectMember.projectId, projectId))
    const member = await createTestAccount({ name: 'Mila Bakker' })
    const viewer = await createTestAccount({ name: 'Sanne Visser' })
    const people = await database.select({ id: user.id, email: user.email }).from(user).where(inArray(user.email, [member.email, viewer.email]))
    extraUsers = people.map(person => person.id)
    await database.insert(projectMember).values([
      { projectId, userId: people.find(person => person.email === member.email)!.id, role: 'member' },
      { projectId, userId: people.find(person => person.email === viewer.email)!.id, role: 'viewer' }
    ])
    const { agent } = (await addAgent(database, owner!.id, projectId, { name: 'Claude', role: 'member', expiresInDays: 30 }))!
    extraUsers.push(agent.userId)
    await database.insert(card).values([
      { projectId, number: 1, rank: 1, title: 'Pick me', backlogSection: 'ready' },
      { projectId, number: 2, rank: 2, title: 'Old news', backlogSection: 'ready', archivedAt: new Date() }
    ])

    await page.goto(url(`/cards/${prefix}-1`), { waitUntil: 'hydration' })
    const trigger = page.getByRole('button', { name: `Assignees of ${prefix}-1: Unassigned. Change assignees` })
    await page.locator('[data-card-assignees]').waitFor()
    await trigger.waitFor()
    expect(await page.locator('[data-card-assignee]').count()).toBe(0)

    // A opens the picker: People first, then Agents with their badge, no Viewers.
    await page.keyboard.press('a')
    await page.getByRole('option', { name: /Mila Bakker/ }).waitFor()
    expect(await page.getByRole('option').allInnerTexts()).toEqual([
      expect.stringContaining('Project Owner'),
      expect.stringContaining('Mila Bakker'),
      expect.stringContaining('Claude')
    ])
    expect(await page.getByRole('option', { name: /Sanne Visser/ }).count()).toBe(0)
    expect(await page.getByRole('option', { name: /Claude/ }).innerText()).toContain('Agent')

    // Toggling saves: a person and an agent.
    await page.getByRole('option', { name: /Mila Bakker/ }).click()
    await page.getByRole('option', { name: /Claude/ }).click()
    await expect.poll(() => page.locator('[data-card-assignee]').count()).toBe(2)
    await waitForIdle(page)

    // "Assign to me" adds the owner, a second time it takes them off.
    await page.locator('[data-assign-me]').click()
    await expect.poll(() => page.locator('[data-card-assignee]').count()).toBe(3)
    await waitForIdle(page)
    await page.keyboard.press('Escape')
    await reloadPage(page)
    await expect.poll(() => page.locator('[data-card-assignee]').count()).toBe(3)
    await page.getByRole('button', { name: /Change assignees/ }).click()
    await page.locator('[data-assign-me]').click()
    await expect.poll(() => page.locator('[data-card-assignee]').count()).toBe(2)
    await waitForIdle(page)
    await page.keyboard.press('Escape')
    await reloadPage(page)
    await expect.poll(() => page.locator('[data-card-assignee]').count()).toBe(2)
    expect(await database.select().from(cardAssignee).where(inArray(cardAssignee.userId, extraUsers))).toHaveLength(2)

    // An archived card lists its assignees without a way to change them.
    const [archived] = await database.select({ id: card.id }).from(card).where(and(eq(card.projectId, projectId), eq(card.number, 2))).limit(1)
    await database.insert(cardAssignee).values({ projectId, cardId: archived!.id, userId: extraUsers[0]! })
    await page.goto(url(`/cards/${prefix}-2`), { waitUntil: 'hydration' })
    await page.locator('[data-card-assignee]').waitFor()
    expect(await page.locator('[data-card-assignees-trigger]').count()).toBe(0)
    await page.keyboard.press('a')
    expect(await page.getByRole('listbox').count()).toBe(0)

    // A Viewer sees the names and no trigger.
    const viewerPage = await openPage('/login')
    await loginTestAccount(viewerPage, viewer)
    await viewerPage.goto(url(`/cards/${prefix}-1`), { waitUntil: 'hydration' })
    await expect.poll(() => viewerPage.locator('[data-card-assignee]').count()).toBe(2)
    expect((await viewerPage.locator('[data-card-assignee]').allInnerTexts()).join(' ')).toMatch(/Mila Bakker[\s\S]*Claude|Claude[\s\S]*Mila Bakker/)
    expect(await viewerPage.locator('[data-card-assignees-trigger]').count()).toBe(0)
    await viewerPage.keyboard.press('a')
    expect(await viewerPage.getByRole('listbox').count()).toBe(0)
  })

  test('show in the card timeline, one line per save, agents marked', async () => {
    const key = `${uniquePrefix()}-1`
    const { page, projectId } = await seedCardPage(created => (rows = created), { prefix: key.slice(0, -2) })
    const [owner] = await database.select({ id: projectMember.userId }).from(projectMember).where(eq(projectMember.projectId, projectId))
    const { agent } = (await addAgent(database, owner!.id, projectId, { name: 'Claude', role: 'member', expiresInDays: 30 }))!
    extraUsers.push(agent.userId)
    await database.insert(card).values({ projectId, number: 1, rank: 1, title: 'Watch me', backlogSection: 'ready' })
    // One save assigns two: one line, the owner first as "themselves". Then the agent takes the owner off.
    await updateCard(database, owner!.id, key, { assigneeIds: [agent.userId, owner!.id] })
    await updateCard(database, agent.userId, key, { assigneeIds: [agent.userId] })

    await page.goto(url(`/cards/${key}`), { waitUntil: 'hydration' })
    const lines = async () => (await page.locator('[data-activity-text]').allInnerTexts())
      .map(text => text.replace(/\s+/g, ' ').trim()).filter(text => text.includes('assigned'))
    await expect.poll(lines).toEqual([
      'Claude Agent unassigned Project Owner',
      'Project Owner assigned themselves and Claude Agent'
    ])
    expect(await page.locator('[data-activity-person] [data-agent-badge]').count()).toBe(1)

    // A change in the picker shows up without a reload.
    await page.getByRole('button', { name: /Change assignees/ }).click()
    await page.getByRole('option', { name: /Claude/ }).click()
    await expect.poll(lines).toEqual([
      'Project Owner unassigned Claude Agent',
      'Claude Agent unassigned Project Owner',
      'Project Owner assigned themselves and Claude Agent'
    ])

    // The project overview has the same lines, with the card they are about.
    await page.goto(url(`/projects/${projectId}`), { waitUntil: 'hydration' })
    await expect.poll(lines).toEqual([
      `Project Owner unassigned Claude Agent from ${key} Watch me`,
      `Claude Agent unassigned Project Owner from ${key} Watch me`,
      `Project Owner assigned themselves and Claude Agent to ${key} Watch me`
    ])
  })
})
