import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { card } from '~~/server/database/schema/card'
import { project } from '~~/server/database/schema/project'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { database, registerCleanup } from '~~/test/e2e-cleanup'
import { statusIdOf } from '~~/test/helpers/status'
import { createEpic } from '~~/test/helpers/epics-page'
import { createDefaultSections } from '#server/services/projects/sections'
import { openPage, reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

let projectId: string | undefined
let userId: string | undefined
let email: string | undefined

registerCleanup(() => {
  const rows = { projectId, userId, email }
  projectId = undefined
  userId = undefined
  email = undefined
  return rows
})

describe('project epics', async () => {
  await setupE2e()

  test('creates an epic and manages issue membership from issue detail', { timeout: 60_000 }, async () => {
    const page = await openPage('/login')
    const account = await createTestAccount()
    email = account.email
    await loginTestAccount(page, account)
    const [owner] = await database.select().from(user).where(eq(user.email, account.email))
    if (!owner) throw new Error('Project owner was not found')
    userId = owner.id
    const [createdProject] = await database.insert(project)
      .values({ ownerId: owner.id, name: 'Confetti', prefix }).returning()
    await syncProjectOwners(database)
    await createDefaultSections(database, createdProject!.id)
    if (!createdProject) throw new Error('Project was not returned')
    projectId = createdProject.id
    const [issue] = await database.insert(card).values({
      projectId, number: 1, rank: 1, title: 'Review release notes', backlogSection: 'ready'
    }).returning()
    if (!issue) throw new Error('Issue was not returned')
    await database.insert(card).values({
      projectId, number: 2, rank: 2, title: 'Check links', type: 'task', parentCardId: issue.id
    })

    await page.goto(new URL(`/projects/${projectId}/backlog`, page.url()).href, { waitUntil: 'hydration' })
    const plan = page.getByRole('navigation', { name: 'Plan' })
    const epicsLink = plan.getByRole('link', { name: 'Epics' })
    await expect.poll(() => epicsLink.getAttribute('href')).toBe(`/projects/${projectId}/epics`)
    // Narrow enough for the slideover rather than the docked panel.
    await page.setViewportSize({ width: 1200, height: 900 })
    await epicsLink.click({ timeout: 2000 })
    await createEpic(page, 'Launch')
    await page.getByRole('button', { name: new RegExp(`${prefix}-3.*Launch`) }).waitFor()
    await createEpic(page, 'Follow-up')
    await page.getByRole('button', { name: new RegExp(`${prefix}-4.*Follow-up`) }).waitFor()
    await reloadPage(page)
    await page.getByRole('button', { name: new RegExp(`${prefix}-4.*Follow-up`) }).waitFor()
    await page.getByRole('button', { name: new RegExp(`${prefix}-4.*Follow-up`) }).click()
    await page.getByRole('link', { name: 'Open epic' }).click()
    await page.waitForURL(url => url.pathname === `/projects/${projectId}/epics` && url.searchParams.get('card') === `${prefix}-4`)
    await page.getByRole('dialog').getByRole('heading', { name: 'Follow-up' }).waitFor()
    await page.getByRole('button', { name: 'Close card details' }).click()
    await plan.getByRole('link', { name: 'Backlog' }).click()
    expect(await page.locator('[data-backlog-list]').getByRole('link', { name: /Launch|Follow-up/ }).count()).toBe(0)
    const backlogRow = page.locator(`[data-card-row="${prefix}-1"]`).locator('xpath=ancestor::tr')
    const launchEpic = backlogRow.getByRole('link', { name: 'Launch', exact: true })
    expect(await launchEpic.count()).toBe(0)
    await page.getByRole('link', { name: new RegExp(`${prefix}-1: Review release notes`) }).click()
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
    await expect.poll(() => header.locator('[data-key-prefix]').locator('xpath=..').textContent()).toBe(`${prefix}-1`)
    await expect.poll(() => trigger.textContent()).toContain('No epic')
    await chooseEpic(`${prefix}-3 Launch`)
    await expect.poll(() => trigger.textContent()).toContain('Launch')
    await trigger.click()
    await expect.poll(
      () => page.getByRole('menuitem', { name: `Open ${prefix}-3` }).getAttribute('href')
    ).toBe(`/projects/${projectId}/backlog?card=${prefix}-3`)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Close card details' }).click()
    await page.waitForURL(url => !url.searchParams.has('card'))
    await expect.poll(() => launchEpic.isVisible()).toBe(true)
    await reloadPage(page)
    await expect.poll(() => launchEpic.getAttribute('href')).toBe(`/projects/${projectId}/backlog?card=${prefix}-3`)
    await expect.poll(() => backlogRow.locator('[data-card-epic]').textContent()).toBe('Launch')
    const issueLink = backlogRow.getByRole('link', { name: new RegExp(`${prefix}-1: Review release notes`) })
    await issueLink.click()
    await chooseEpic(`${prefix}-4 Follow-up`)
    await page.getByRole('button', { name: 'Close card details' }).click()
    await page.waitForURL(url => !url.searchParams.has('card'))
    await backlogRow.getByRole('link', { name: 'Follow-up', exact: true }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe(`/projects/${projectId}/backlog`)
    await expect.poll(() => new URL(page.url()).searchParams.get('card')).toBe(`${prefix}-4`)
    await expect.poll(() => detail.getByText('0 of 1', { exact: true }).count()).toBe(1)
    await expect.poll(() => page.getByRole('dialog').locator('[data-card-type]').textContent()).toBe('Epic')
    await page.getByRole('heading', { name: 'Follow-up', exact: true }).click()
    await detail.getByRole('textbox').fill('Release follow-up')
    await detail.getByRole('button', { name: 'Confirm title' }).click()
    await page.getByRole('heading', { name: 'Release follow-up' }).waitFor()
    await page.goto(new URL(`/projects/${projectId}/board`, page.url()).href, { waitUntil: 'hydration' })
    const boardCard = page.locator(`[data-board-card="${prefix}-1"]`)
    const epicBadge = boardCard.locator('[data-card-epic]')
    await expect.poll(() => epicBadge.textContent()).toContain('Release follow-up')
    await expect.poll(() => boardCard.locator('[data-card-key]').textContent()).toBe(`${prefix}-1`)
    await boardCard.click()
    await openEpic(`${prefix}-4`)
    await page.waitForURL(url => url.pathname === `/projects/${projectId}/board` && url.searchParams.get('card') === `${prefix}-4`)
    await page.getByRole('dialog').getByRole('heading', { name: 'Release follow-up' }).waitFor()
    await detail.getByRole('link', { name: new RegExp(`${prefix}-1.*Review release notes`) }).click()
    await detail.getByRole('button', { name: `Change the status of ${prefix}-1` }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Done' }).click()
    await openEpic(`${prefix}-4`)
    await expect.poll(() => detail.getByText('1 of 1', { exact: true }).count()).toBe(1)
    await detail.getByRole('link', { name: new RegExp(`${prefix}-1.*Review release notes`) }).click()
    await chooseEpic('No epic')
    await expect.poll(() => trigger.textContent()).toContain('No epic')
    await page.getByRole('button', { name: 'Close card details' }).click()
    await boardCard.waitFor()
    await expect.poll(() => epicBadge.count()).toBe(0)
    await boardCard.click()
    await detail.getByText('Check links', { exact: true }).waitFor()
    const [updated] = await database.select().from(card).where(eq(card.id, issue.id))
    expect(updated).toMatchObject({ backlogSection: 'ready', rank: 1, statusId: await statusIdOf(database, updated!.projectId, 'done') })
  })
})
