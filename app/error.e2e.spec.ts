/// <reference types="node" />
import { env } from 'node:process'
import { fileURLToPath } from 'node:url'

import { createPage, setup } from '@nuxt/test-utils/e2e'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { project } from '~~/server/database/schema/project'
import {
  createTestAccount,
  loginTestAccount,
  type TestAccount
} from '~~/test/fixtures/auth'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
let projectId: string | undefined
let emails: string[] = []
let sharedEmail: string | undefined
let account: TestAccount

afterEach(async () => {
  if (projectId) {
    await database.delete(project).where(eq(project.id, projectId))
    projectId = undefined
  }

  if (emails.length) {
    await database.delete(user).where(inArray(user.email, emails))
    emails = []
  }
})

afterAll(async () => {
  if (sharedEmail) {
    await database.delete(user).where(eq(user.email, sharedEmail))
  }

  await database.$client.end()
})

describe('error page', async () => {
  await setup({
    browser: true,
    nuxtConfig: {
      hooks: {
        'pages:extend'(pages) {
          pages.push({
            name: 'test-error',
            path: '/test-error',
            file: fileURLToPath(new URL('./unexpected-error.e2e.fixture.vue', import.meta.url))
          })
        }
      }
    }
  })
  beforeAll(async () => {
    account = await createTestAccount()
    sharedEmail = account.email
  })

  test('shows a friendly 404 for an unknown route', async () => {
    const page = await createPage('/login')
    await loginTestAccount(page, account)

    const response = await page.goto(new URL('/missing', page.url()).href)

    expect(response?.status()).toBe(404)
    await expect.poll(
      () => page.getByRole('heading', { name: 'Uh oh! This page left the party' }).isVisible()
    ).toBe(true)
    await page.getByRole('link', { name: 'Back to projects' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/')
  })

  test('does not reveal an inaccessible project', async () => {
    const page = await createPage('/login')
    const ownerAccount = await createTestAccount({ name: 'Project Owner' })
    emails.push(ownerAccount.email)
    await loginTestAccount(page, account)

    const [owner] = await database
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, ownerAccount.email))

    if (!owner) {
      throw new Error('Project owner was not found')
    }

    const [created] = await database
      .insert(project)
      .values({ ownerId: owner.id, name: 'Private project', prefix: 'PRIV' })
      .returning({ id: project.id })

    if (!created) {
      throw new Error('Project was not returned after creation')
    }

    projectId = created.id

    // Login is rate limited, so one account checks both project routes.
    for (const suffix of ['', '/backlog']) {
      const response = await page.goto(
        new URL(`/projects/${projectId}${suffix}`, page.url()).href
      )

      expect(response?.status()).toBe(404)
      await expect.poll(
        () => page.getByRole('heading', { name: 'Uh oh! This page left the party' }).isVisible()
      ).toBe(true)
      await expect.poll(
        () => page.getByText('Private project', { exact: true }).count()
      ).toBe(0)
    }
  })

  test('shows a generic page for an unexpected error', async () => {
    const page = await createPage('/login')
    await loginTestAccount(page, account)

    const response = await page.goto(new URL('/test-error', page.url()).href)

    expect(response?.status()).toBe(500)
    await expect.poll(
      () => page.getByRole('heading', { name: 'Something went wrong' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByText('500', { exact: true }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByText('This page left the party', { exact: false }).count()
    ).toBe(0)
  })
})
