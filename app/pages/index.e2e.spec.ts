/// <reference types="node" />
import { env } from 'node:process'

import { createPage, setup } from '@nuxt/test-utils/e2e'
import { inArray } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '../../server/database'
import { user } from '../../server/database/schema/auth'
import { project } from '../../server/database/schema/project'
import { createTestAccount, loginTestAccount } from '../../test/fixtures/auth'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
const projectIds: string[] = []
const emails: string[] = []

afterEach(async () => {
  if (projectIds.length) {
    await database.delete(project).where(inArray(project.id, projectIds.splice(0)))
  }

  if (emails.length) {
    await database.delete(user).where(inArray(user.email, emails.splice(0)))
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('project list', async () => {
  await setup({ browser: true })

  test('shows an empty state and only projects owned by the user', async () => {
    const page = await createPage('/login')
    const owner = await createTestAccount({ name: 'Project Owner' })
    const otherOwner = await createTestAccount({ name: 'Other Owner' })
    emails.push(owner.email, otherOwner.email)
    await loginTestAccount(page, owner)
    await page.goto(new URL('/', page.url()).href)

    await expect.poll(
      () => page.getByRole('heading', { name: 'No projects yet' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('link', { name: 'Create project' }).count()
    ).toBe(1)

    const owners = await database
      .select({ id: user.id, email: user.email })
      .from(user)
      .where(inArray(user.email, emails))
    const ownerId = owners.find(user => user.email === owner.email)!.id
    const otherOwnerId = owners.find(user => user.email === otherOwner.email)!.id
    const created = await database.insert(project).values([
      { ownerId, name: 'Visible project', prefix: 'VP' },
      { ownerId: otherOwnerId, name: 'Hidden project', prefix: 'HP' }
    ]).returning({ id: project.id })
    projectIds.push(...created.map(project => project.id))

    await page.reload()

    const projectLink = page.getByRole('link', { name: /Visible project/ })
    await expect.poll(() => projectLink.isVisible()).toBe(true)
    await expect.poll(
      () => projectLink.getByText('VP', { exact: true }).isVisible()
    ).toBe(true)
    await expect.poll(() => projectLink.getAttribute('href')).toBe(
      `/projects/${created[0]!.id}`
    )
    await expect.poll(
      () => page.getByText('Hidden project').count()
    ).toBe(0)

    await page.getByRole('button', { name: 'Open navigation' }).click()
    const navigation = page.getByRole('navigation', { name: 'Open navigation' })
    await expect.poll(
      () => navigation.getByRole('heading', { name: 'Projects' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => navigation.getByRole('link', { name: 'Create project' }).count()
    ).toBe(2)
    await expect.poll(
      () => navigation.getByRole('link', { name: 'Visible project' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => navigation.getByText('Hidden project').count()
    ).toBe(0)
  })
})
