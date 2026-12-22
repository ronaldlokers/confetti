/// <reference types="node" />
import { env } from 'node:process'

import { themeColor, setupE2e, settle } from '~~/test/e2e'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'

import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { domainEvent } from '~~/server/database/schema/domain-event'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { openPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

const databaseUrl = env.CONFETTI_DATABASE_URL

if (!databaseUrl) {
  throw new Error('CONFETTI_DATABASE_URL is required for E2E tests')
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

describe('create project page', { timeout: 30000 }, async () => {
  await setupE2e()

  test('creates a project from the navigation', async () => {
    const page = await openPage('/login')
    const account = await createTestAccount({ name: 'Project Owner' })
    registeredEmail = account.email
    await loginTestAccount(page, account)
    await page.goto(new URL('/', page.url()).href, { waitUntil: 'hydration' })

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

    await page.getByLabel('Key prefix').fill('1')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect.poll(
      () => page.getByText('Use 2–4 letters or numbers, starting with a letter.').isVisible()
    ).toBe(true)

    await page.getByLabel('Key prefix').fill('ABCDE')
    await expect.poll(
      () => page.getByLabel('Key prefix').inputValue()
    ).toBe('ABCDE')
    await expect.poll(
      () => page.getByText('Use no more than 4 characters.').isVisible()
    ).toBe(true)

    await page.getByLabel('Project name').fill(' Confetti ')
    await page.getByLabel('Key prefix').fill(prefix.toLowerCase())
    await expect.poll(
      () => page.getByLabel('Key prefix').getAttribute('aria-invalid')
    ).toBe('false')
    await page.getByRole('button', { name: 'Create project' }).click()

    await expect.poll(() => new URL(page.url()).pathname).toMatch(
      /^\/projects\/[0-9a-f-]{36}\/backlog$/
    )

    const projectId = new URL(page.url()).pathname.split('/').at(-2)!
    createdProjectId = projectId
    const [created] = await database
      .select({ name: project.name, prefix: project.prefix })
      .from(project)
      .where(eq(project.id, projectId))

    expect(created).toEqual({ name: 'Confetti', prefix })

    await page.goto(new URL('/projects/new', page.url()).href, { waitUntil: 'hydration' })
    await page.getByLabel('Project name').fill('Another project')
    await page.getByLabel('Key prefix').fill(prefix)
    await page.getByRole('button', { name: 'Create project' }).click()

    await expect.poll(
      () => page.getByText(
        'That project prefix is already in use. Choose another prefix.'
      ).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByLabel('Key prefix').getAttribute('aria-invalid')
    ).toBe('true')
  })
  test('suggests the prefix from the name until it is edited and previews the first keys', async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    registeredEmail = account.email
    await loginTestAccount(page, account)
    await page.goto(new URL('/projects/new', page.url()).href, { waitUntil: 'hydration' })

    const prefix = page.getByLabel('Key prefix')
    const preview = page.locator('[data-key-preview]')
    const source = page.locator('[data-prefix-source]')
    const previewText = () => preview.innerText().then(text => text.replace(/\s+/g, ' ').trim())

    await expect.poll(() => previewText()).toBe('KEY-1 First card title KEY-2 …and so on')

    await page.getByLabel('Project name').fill('Confetti docs')
    await expect.poll(() => prefix.inputValue()).toBe('CD')
    await expect.poll(() => previewText()).toBe('CD-1 First card title CD-2 …and so on')
    await expect.poll(() => source.innerText()).toContain('Suggested from the name')

    await page.getByLabel('Project name').fill('Confetti docs app')
    await expect.poll(() => prefix.inputValue()).toBe('CDA')

    await prefix.fill('zz')
    await expect.poll(() => previewText()).toBe('ZZ-1 First card title ZZ-2 …and so on')
    await expect.poll(() => source.innerText()).toContain('Set manually')
    await page.getByLabel('Project name').fill('Other name')
    await settle(page)
    expect(await prefix.inputValue()).toBe('zz')

    await page.getByRole('button', { name: 'Use suggestion' }).click()
    await expect.poll(() => prefix.inputValue()).toBe('ON')
    await expect.poll(() => source.innerText()).toContain('Suggested from the name')
    await expect.poll(() => page.getByRole('button', { name: 'Use suggestion' }).count()).toBe(0)

    // Emptying a manual prefix hands control back to the name.
    await prefix.fill('zz')
    await prefix.fill('')
    await expect.poll(() => prefix.inputValue()).toBe('ON')
  })

  test('avoids prefixes already in use and lists them', async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    registeredEmail = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select({ id: user.id }).from(user).where(eq(user.email, account.email))
    await database.insert(project).values({ ownerId: owner!.id, name: 'First', prefix: 'CD' })
    await syncProjectOwners(database)
    await page.goto(new URL('/projects/new', page.url()).href, { waitUntil: 'hydration' })

    await expect.poll(() => page.getByText('Prefixes in use: CD').isVisible()).toBe(true)
    await page.getByLabel('Project name').fill('Confetti docs')
    await expect.poll(() => page.getByLabel('Key prefix').inputValue()).toBe('CD2')
  })

  test('fits a narrow screen without sideways scrolling', async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    registeredEmail = account.email
    await loginTestAccount(page, account)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(new URL('/projects/new', page.url()).href, { waitUntil: 'hydration' })
    await page.getByLabel('Project name').fill('Confetti docs')

    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    await expect.poll(overflow).toBeLessThanOrEqual(0)
    const submit = await page.getByRole('button', { name: 'Create project' }).boundingBox()
    expect(submit!.x).toBeGreaterThanOrEqual(0)
    expect(submit!.x + submit!.width).toBeLessThanOrEqual(390)
    const rightmost = () => page.locator('form').evaluate(element => Math.max(...[...element.querySelectorAll('*')].map(child => child.getBoundingClientRect().right)))
    await expect.poll(rightmost).toBeLessThanOrEqual(390)
  })

  test('focuses form inputs with the design ring in dark and light mode', async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    registeredEmail = account.email
    await loginTestAccount(page, account)
    await page.goto(new URL('/projects/new', page.url()).href, { waitUntil: 'hydration' })

    const input = page.getByLabel('Project name')
    await input.focus()
    for (const mode of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: mode })
      await page.locator(`html.${mode}`).waitFor({ state: 'attached' })
      await expect.poll(
        () => input.evaluate(element => getComputedStyle(element).boxShadow)
      ).toContain(await themeColor(page, '--cf-ring'))
    }
  })
})
