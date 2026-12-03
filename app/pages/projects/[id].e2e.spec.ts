/// <reference types="node" />
import { env } from 'node:process'

import { createPage, setup } from '@nuxt/test-utils/e2e'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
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

describe('project shell', async () => {
  await setup({ browser: true })

  test('shows the project and its workflow entry points', async () => {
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

    const [created] = await database
      .insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix: 'CF' })
      .returning({ id: project.id })

    if (!created) {
      throw new Error('Project was not returned after creation')
    }

    projectId = created.id
    await page.goto(new URL(`/projects/${projectId}`, page.url()).href)

    await expect.poll(
      () => page.getByRole('heading', { name: 'Confetti', level: 1 }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByText('CF', { exact: true }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('link', { name: 'Projects' }).getAttribute('href')
    ).toBe('/')
    await expect.poll(
      () => page.getByRole('link', { name: /Backlog/ }).getAttribute('href')
    ).toBe(`/projects/${projectId}`)
    await expect.poll(
      () => page.getByRole('link', { name: /Board/ }).getAttribute('href')
    ).toBe(`/projects/${projectId}/board`)
  })
})
