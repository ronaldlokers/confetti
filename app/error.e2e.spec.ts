/// <reference types="node" />

import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { database, deleteCreatedRows, registerCleanup } from '~~/test/e2e-cleanup'
import { user } from '~~/server/database/schema/auth'
import { createDefaultSections } from '#server/services/projects/sections'
import { project } from '~~/server/database/schema/project'
import {
  createTestAccount,
  loginTestAccount,
  type TestAccount
} from '~~/test/fixtures/auth'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

let projectId: string | undefined
let emails: string[] = []
let sharedEmail: string | undefined
let account: TestAccount

registerCleanup(() => {
  const rows = { projectId, emails }
  projectId = undefined
  emails = []
  return rows
})
afterAll(() => deleteCreatedRows({ email: sharedEmail }))

describe('error page', async () => {
  await setupE2e()
  beforeAll(async () => {
    account = await createTestAccount()
    sharedEmail = account.email
  })

  test('shows a friendly 404 for an unknown route', async () => {
    const page = await openPage('/login')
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
    const page = await openPage('/login')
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
      .values({ ownerId: owner.id, name: 'Private project', prefix })
      .returning({ id: project.id })
    await syncProjectOwners(database)

    if (!created) {
      throw new Error('Project was not returned after creation')
    }

    await createDefaultSections(database, created.id)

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
    const page = await openPage('/login')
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
