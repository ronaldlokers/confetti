/// <reference types="node" />
import { env } from 'node:process'

import { createPage, setup } from '@nuxt/test-utils/e2e'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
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
let email: string | undefined

afterEach(async () => {
  if (projectId) {
    await database.delete(card).where(eq(card.projectId, projectId))
    await database.delete(project).where(eq(project.id, projectId))
    projectId = undefined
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

  test('shows an owned card with safe Markdown', { timeout: 15_000 }, async () => {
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
      () => page.getByRole('link', { name: 'Confetti backlog' }).getAttribute('href')
    ).toBe(`/projects/${projectId}`)
    const details = page.getByRole('complementary', { name: 'Card details' })
    await expect.poll(() => details.getByText('In progress').isVisible()).toBe(true)
    await expect.poll(() => details.getByText('Ready').isVisible()).toBe(true)
    await expect.poll(
      () => details.getByRole('link', { name: 'Confetti' }).getAttribute('href')
    ).toBe(`/projects/${projectId}`)

    const outsideLink = page.getByRole('link', { name: 'Outside' })
    await expect.poll(() => outsideLink.getAttribute('target')).toBe('_blank')
    await expect.poll(() => outsideLink.getAttribute('rel')).toBe('noopener noreferrer')
    expect(await page.locator('article script').count()).toBe(0)
    await expect.poll(() => page.getByText('<script>alert("unsafe")</script>').isVisible())
      .toBe(true)

    const malformedStatus = await page.evaluate(async () => {
      return (await fetch('/api/v1/cards/not-a-card-key')).status
    })
    expect(malformedStatus).toBe(404)
  })
})
