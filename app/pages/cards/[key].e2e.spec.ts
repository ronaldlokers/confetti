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

describe('card details', async () => {
  await setup({ browser: true })

  test('shows and edits an owned card with safe Markdown', { timeout: 60_000 }, async () => {
    const page = await createPage('/login')
    const account = await createTestAccount({ name: 'Project Owner' })
    email = account.email
    await loginTestAccount(page, account)

    const [owner] = await database
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, account.email))

    if (!owner) {
      throw new Error('Project owner was not found')
    }
    userId = owner.id

    const [createdProject] = await database
      .insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning({ id: project.id })

    if (!createdProject) {
      throw new Error('Project was not returned after creation')
    }

    projectId = createdProject.id
    await database.insert(card).values({
      projectId,
      number: 1,
      rank: 1,
      title: 'Show card details',
      description: '# Acceptance criteria\n\n[Outside](https://example.com)\n\n<script>alert("unsafe")</script>',
      backlogSection: 'ready',
      status: 'in_progress'
    })

    await page.goto(new URL('/cards/CF-1', page.url()).href)

    await expect.poll(
      () => page.getByRole('heading', { name: 'Show card details', level: 1 }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('heading', { name: 'Acceptance criteria', level: 2 }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Backlog' }).getAttribute('href')
    ).toBe(`/projects/${projectId}`)
    const sidebarBacklog = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Backlog' })
    await expect.poll(() => sidebarBacklog.count()).toBe(1)
    await expect.poll(() => sidebarBacklog.getAttribute('href')).toBe(`/projects/${projectId}`)
    const details = page.locator('[aria-labelledby="card-details-heading"]')
    await expect.poll(() => details.isVisible()).toBe(true)
    await expect.poll(() => page.getByText('In progress', { exact: true }).isVisible()).toBe(true)
    await expect.poll(
      () => details.getByRole('button', { name: 'Change the backlog section of CF-1' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => details.getByRole('link', { name: 'Confetti' }).getAttribute('href')
    ).toBe(`/projects/${projectId}`)

    const outsideLink = page.getByRole('link', { name: 'Outside' })
    await expect.poll(() => outsideLink.getAttribute('target')).toBe('_blank')
    await expect.poll(() => outsideLink.getAttribute('rel')).toBe('noopener noreferrer')
    expect(await page.locator('article script').count()).toBe(0)
    await expect.poll(() => page.getByText('<script>alert("unsafe")</script>').isVisible())
      .toBe(true)

    await page.getByRole('heading', { name: 'Show card details', level: 1 }).click()
    await page.getByRole('textbox').fill('Updated card details')
    await page.getByRole('button', { name: 'Confirm title' }).click()
    await expect.poll(
      () => page.getByRole('heading', { name: 'Updated card details', level: 1 }).isVisible()
    ).toBe(true)

    await page.getByRole('heading', { name: 'Acceptance criteria', level: 2 }).click()
    await page.locator('[contenteditable="true"]').fill('Updated description')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => page.getByText('Updated description', { exact: true }).isVisible()).toBe(true)

    await details.getByRole('button', { name: 'Change the backlog section of CF-1' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Inbox' }).click()
    await expect.poll(() => details.getByText('Inbox', { exact: true }).isVisible()).toBe(true)
    await page.getByRole('button', { name: 'Change the status of CF-1' }).click()
    await page.getByText('Done', { exact: true }).last().click()
    await expect.poll(() => page.getByText('Done', { exact: true }).isVisible()).toBe(true)
    expect(await details.getByRole('button', { name: 'Change the backlog section of CF-1' }).count()).toBe(0)

    const malformedStatus = await page.evaluate(async () => {
      return (await fetch('/api/v1/cards/not-a-card-key')).status
    })
    expect(malformedStatus).toBe(404)
  })
})
