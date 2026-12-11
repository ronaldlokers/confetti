/// <reference types="node" />
import { env } from 'node:process'

import { createPage, setup } from '@nuxt/test-utils/e2e'
import { eq, or, sql } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
let projectId: string | undefined
let userId: string | undefined
let email: string | undefined

afterEach(async () => {
  const createdProjectId = projectId
  const createdUserId = userId
  projectId = undefined
  userId = undefined

  if (createdProjectId || createdUserId) {
    await database.transaction(async (transaction) => {
      await transaction.execute(sql`set local session_replication_role = replica`)
      await transaction.delete(domainEvent).where(or(
        createdProjectId ? eq(domainEvent.projectId, createdProjectId) : undefined,
        createdUserId ? eq(domainEvent.actorId, createdUserId) : undefined
      ))
      if (createdProjectId) {
        await transaction.delete(card).where(eq(card.projectId, createdProjectId))
        await transaction.delete(project).where(eq(project.id, createdProjectId))
      }
    })
  }

  if (email) {
    await database.delete(user).where(eq(user.email, email))
    email = undefined
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('project epics', async () => {
  await setup({ browser: true })

  test('creates an epic and manages issue membership from issue detail', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' }).returning()
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    const [issue] = await database.insert(card).values({
      projectId, number: 1, rank: 1, title: 'Review release notes', backlogSection: 'ready'
    }).returning()
    if (!issue) throw new Error('Issue was not returned')
    await database.insert(card).values({
      projectId, number: 2, rank: 2, title: 'Check links', type: 'task', parentCardId: issue.id
    })

    await page.goto(new URL(`/projects/${projectId}`, page.url()).href)
    const sidebar = page.getByRole('navigation', { name: 'Main navigation' })
    const epicsLink = sidebar.getByRole('link', { name: 'Epics' })
    await expect.poll(() => epicsLink.getAttribute('href')).toBe(`/projects/${projectId}/epics`)
    await epicsLink.click({ timeout: 2000 })
    await page.getByRole('textbox', { name: 'Epic title' }).fill('Launch')
    await page.getByRole('button', { name: 'Create epic' }).click()
    await page.getByRole('link', { name: /CF-3.*Launch/ }).waitFor()
    await page.getByRole('textbox', { name: 'Epic title' }).fill('Follow-up')
    await page.getByRole('button', { name: 'Create epic' }).click()
    await page.getByRole('link', { name: /CF-4.*Follow-up/ }).waitFor()
    await page.reload()
    await page.getByRole('link', { name: /CF-4.*Follow-up/ }).waitFor()
    await page.getByRole('link', { name: /CF-4.*Follow-up/ }).click()
    await page.waitForURL(url => url.pathname === `/projects/${projectId}/epics` && url.searchParams.get('card') === 'CF-4')
    await page.getByRole('dialog').getByRole('heading', { name: 'Follow-up' }).waitFor()
    await page.getByRole('button', { name: 'Close card details' }).click()
    await sidebar.getByRole('link', { name: 'Backlog' }).click()
    expect(await page.locator('[data-backlog-list]').getByRole('link', { name: /Launch|Follow-up/ }).count()).toBe(0)
    const backlogRow = page.locator('[data-card-row="CF-1"]').locator('xpath=ancestor::tr')
    const launchEpic = backlogRow.getByRole('link', { name: 'Launch', exact: true })
    expect(await launchEpic.count()).toBe(0)
    await page.getByRole('link', { name: /CF-1: Review release notes/ }).click()
    const detail = page.locator('[data-card-detail]')
    const header = page.getByRole('dialog').locator('header')
    const trigger = detail.getByRole('button', { name: 'Change epic' })
    const chooseEpic = async (label: string) => {
      await trigger.click()
      await page.getByRole('menuitemcheckbox', { name: label }).click()
    }
    const openEpic = async (key: string) => {
      await trigger.click()
      await page.getByRole('menuitem', { name: `Open ${key}` }).click()
    }
    await expect.poll(() => header.locator('[data-key-prefix]').locator('xpath=..').textContent()).toBe('CF-1')
    await expect.poll(() => trigger.textContent()).toContain('No epic')
    await chooseEpic('CF-3 Launch')
    await expect.poll(() => trigger.textContent()).toContain('Launch')
    await trigger.click()
    await expect.poll(
      () => page.getByRole('menuitem', { name: 'Open CF-3' }).getAttribute('href')
    ).toBe(`/projects/${projectId}?card=CF-3`)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Close card details' }).click()
    await page.waitForURL(url => !url.searchParams.has('card'))
    await expect.poll(() => launchEpic.isVisible()).toBe(true)
    await page.reload()
    await expect.poll(() => launchEpic.getAttribute('href')).toBe(`/projects/${projectId}?card=CF-3`)
    await expect.poll(() => backlogRow.locator('[data-card-epic]').textContent()).toBe('Launch')
    const issueLink = backlogRow.getByRole('link', { name: /CF-1: Review release notes/ })
    await issueLink.click()
    await chooseEpic('CF-4 Follow-up')
    await page.getByRole('button', { name: 'Close card details' }).click()
    await page.waitForURL(url => !url.searchParams.has('card'))
    await backlogRow.getByRole('link', { name: 'Follow-up', exact: true }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}`)
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe('CF-4')
    await expect.poll(() => detail.getByText('0 of 1', { exact: true }).count()).toBe(1)
    await expect.poll(() => page.getByRole('dialog').locator('[data-card-type]').textContent()).toBe('Epic')
    await page.getByRole('heading', { name: 'Follow-up', exact: true }).click()
    await detail.getByRole('textbox').fill('Release follow-up')
    await detail.getByRole('button', { name: 'Confirm title' }).click()
    await page.getByRole('heading', { name: 'Release follow-up' }).waitFor()
    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href)
    const boardCard = page.locator('[data-board-card="CF-1"]')
    const epicBadge = boardCard.locator('[data-card-epic]')
    await expect.poll(() => epicBadge.textContent()).toContain('Release follow-up')
    await expect.poll(() => boardCard.locator('[data-card-key]').textContent()).toBe('CF-1')
    await boardCard.click()
    await openEpic('CF-4')
    await page.waitForURL(url => url.pathname === `/projects/${projectId}/board` && url.searchParams.get('card') === 'CF-4')
    await page.getByRole('dialog').getByRole('heading', { name: 'Release follow-up' }).waitFor()
    await detail.getByRole('link', { name: /CF-1.*Review release notes/ }).click()
    await detail.getByRole('button', { name: 'Change the status of CF-1' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Done' }).click()
    await openEpic('CF-4')
    await expect.poll(() => detail.getByText('1 of 1', { exact: true }).count()).toBe(1)
    await detail.getByRole('link', { name: /CF-1.*Review release notes/ }).click()
    await chooseEpic('No epic')
    await expect.poll(() => trigger.textContent()).toContain('No epic')
    await page.getByRole('button', { name: 'Close card details' }).click()
    await boardCard.waitFor()
    await expect.poll(() => epicBadge.count()).toBe(0)
    await boardCard.click()
    await detail.getByText('Check links', { exact: true }).waitFor()
    const [updated] = await database.select().from(card).where(eq(card.id, issue.id))
    expect(updated).toMatchObject({ backlogSection: 'ready', rank: 1, status: 'done' })
  })
})
