/// <reference types="node" />
import { env } from 'node:process'

import { createPage, setup } from '@nuxt/test-utils/e2e'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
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
let createdProjectId: string | undefined
let registeredEmail: string | undefined

afterEach(async () => {
  let projectId = createdProjectId
  const email = registeredEmail
  createdProjectId = undefined
  registeredEmail = undefined

  if (!projectId && email) {
    const [ownedProject] = await database
      .select({ id: project.id })
      .from(project)
      .innerJoin(user, eq(project.ownerId, user.id))
      .where(eq(user.email, email))
    projectId = ownedProject?.id
  }

  if (projectId) {
    await database.transaction(async (transaction) => {
      await transaction.execute(sql`set local session_replication_role = replica`)
      await transaction.delete(domainEvent).where(eq(domainEvent.projectId, projectId))
    })
    await database.delete(project).where(eq(project.id, projectId))
  }

  if (email) {
    await database.delete(user).where(eq(user.email, email))
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('create project page', async () => {
  await setup({ browser: true })

  test('creates a project from the navigation', async () => {
    const page = await createPage('/login')
    const account = await createTestAccount({ name: 'Project Owner' })
    registeredEmail = account.email
    await loginTestAccount(page, account)
    await page.goto(new URL('/', page.url()).href)

    const newProjectLink = page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'New project' })
    await expect.poll(() => newProjectLink.count()).toBe(1)
    await expect.poll(() => newProjectLink.getAttribute('href')).toBe('/projects/new')
    await newProjectLink.click()

    await expect.poll(() => new URL(page.url()).pathname).toBe('/projects/new')

    await page.getByRole('button', { name: 'Create project' }).click()

    await expect.poll(
      () => page.getByText('Enter a project name.').isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByText('Use 2–10 letters or numbers, starting with a letter.').isVisible()
    ).toBe(true)

    await page.getByLabel('Project prefix').fill('ABCDEFGHIJK')
    await expect.poll(
      () => page.getByLabel('Project prefix').inputValue()
    ).toBe('ABCDEFGHIJK')
    await expect.poll(
      () => page.getByText('Use no more than 10 characters.').isVisible()
    ).toBe(true)

    await page.getByLabel('Project name').fill(' Confetti ')
    await page.getByLabel('Project prefix').fill('cf')
    await expect.poll(
      () => page.getByLabel('Project prefix').getAttribute('aria-invalid')
    ).toBe('false')
    await page.getByRole('button', { name: 'Create project' }).click()

    await expect.poll(() => new URL(page.url()).pathname).toMatch(
      /^\/projects\/[0-9a-f-]{36}$/
    )

    const projectId = new URL(page.url()).pathname.split('/').at(-1)!
    createdProjectId = projectId
    const [created] = await database
      .select({ name: project.name, prefix: project.prefix })
      .from(project)
      .where(eq(project.id, projectId))

    expect(created).toEqual({ name: 'Confetti', prefix: 'CF' })

    await page.goto(new URL('/projects/new', page.url()).href)
    await page.getByLabel('Project name').fill('Another project')
    await page.getByLabel('Project prefix').fill('CF')
    await page.getByRole('button', { name: 'Create project' }).click()

    await expect.poll(
      () => page.getByText(
        'That project prefix is already in use. Choose another prefix.'
      ).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByLabel('Project prefix').getAttribute('aria-invalid')
    ).toBe('true')
  })
  test('focuses form inputs with the design ring in dark and light mode', async () => {
    const page = await createPage('/login')
    const account = await createTestAccount()
    registeredEmail = account.email
    await loginTestAccount(page, account)
    await page.goto(new URL('/projects/new', page.url()).href)

    const input = page.getByLabel('Project name')
    await input.focus()
    for (const [mode, ring] of [['dark', 'rgb(216, 180, 254)'], ['light', 'rgb(147, 51, 234)']] as const) {
      await page.emulateMedia({ colorScheme: mode })
      await expect.poll(
        () => input.evaluate(element => getComputedStyle(element).boxShadow)
      ).toContain(ring)
    }
  })
})
