/// <reference types="node" />
import { env } from 'node:process'

import { createPage, setup } from '@nuxt/test-utils/e2e'
import { eq, sql } from 'drizzle-orm'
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
let email: string | undefined

afterEach(async () => {
  const createdProjectId = projectId
  projectId = undefined

  if (createdProjectId) {
    await database.transaction(async (transaction) => {
      await transaction.execute(sql`set local session_replication_role = replica`)
      await transaction
        .delete(domainEvent)
        .where(eq(domainEvent.projectId, createdProjectId))
    })
    await database.delete(card).where(eq(card.projectId, createdProjectId))
    await database.delete(project).where(eq(project.id, createdProjectId))
  }

  if (email) {
    await database.delete(user).where(eq(user.email, email))
    email = undefined
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('project page', async () => {
  await setup({ browser: true })

  test('shows its workflow and creates a card', { timeout: 15_000 }, async () => {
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

    await page.keyboard.press('c')
    await expect.poll(
      () => page.getByRole('dialog', { name: 'Create a card' }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByLabel('Title').evaluate(element => element === document.activeElement)
    ).toBe(true)

    await page.getByRole('dialog', { name: 'Create a card' })
      .getByRole('button', { name: 'Create card' })
      .click()
    await expect.poll(
      () => page.getByText('Enter a card title.').isVisible()
    ).toBe(true)

    await page.getByLabel('Title').fill('Markdown editor')
    const editor = page.locator(
      '[contenteditable="true"][aria-labelledby="card-description-label"]'
    )
    await editor.fill('Acceptance criteria')
    await page.getByRole('button', { name: 'Table' }).click()
    await page.getByRole('menuitem', { name: 'Insert table' }).click()
    await editor.locator('th').first().click()
    await page.keyboard.type('Browser')
    await page.keyboard.press('Tab')
    await page.keyboard.type('Result')
    await page.keyboard.press('Control+Enter')

    await expect.poll(
      () => page.getByText('CF-1 — Markdown editor', { exact: true }).isVisible()
    ).toBe(true)
    await expect.poll(
      () => page.getByRole('dialog', { name: 'Create a card' }).isVisible()
    ).toBe(false)

    const [createdCard] = await database
      .select({
        number: card.number,
        title: card.title,
        description: card.description,
        backlogSection: card.backlogSection
      })
      .from(card)
      .where(eq(card.projectId, projectId))

    expect(createdCard).toMatchObject({
      number: 1,
      title: 'Markdown editor',
      backlogSection: 'inbox'
    })
    expect(createdCard?.description).toContain('Acceptance criteria')
    expect(createdCard?.description).toContain('Browser')
    expect(createdCard?.description).toContain('|')

    await page.getByRole('button', { name: 'Create card' }).click()
    await page.getByLabel('Title').fill('Keep this title')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(
      () => page.getByRole('dialog', { name: 'Discard this card?' }).isVisible()
    ).toBe(true)
    await page.getByRole('button', { name: 'Keep editing' }).click()
    await expect.poll(() => page.getByLabel('Title').inputValue()).toBe('Keep this title')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect.poll(
      () => page.getByRole('dialog', { name: 'Create a card' }).isVisible()
    ).toBe(false)
  })
})
