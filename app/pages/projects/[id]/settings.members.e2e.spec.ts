import { url } from '@nuxt/test-utils/e2e'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { project } from '~~/server/database/schema/project'
import { projectMember } from '~~/server/database/schema/project-member'
import type { ProjectMemberRole } from '~~/shared/constants/project'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { createTestAccount } from '~~/test/fixtures/auth'
import { seedCardPage } from '~~/test/helpers/card-page'
import { reloadPage, type E2ePage as Page } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

// Accounts and projects made next to the seeded one; removed with it.
const extraEmails: string[] = []
const extraProjects: string[] = []

async function account(name: string) {
  const created = await createTestAccount({ name })
  extraEmails.push(created.email)
  const [row] = await database.select({ id: user.id }).from(user).where(eq(user.email, created.email))
  return { ...created, id: row!.id }
}

const roleOf = async (projectId: string, userId: string) =>
  (await database.select({ role: projectMember.role }).from(projectMember)
    .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, userId))))[0]?.role

async function seed(role: ProjectMemberRole = 'owner') {
  const seeded = await seedCardPage(created => (rows = created))
  await database.update(projectMember).set({ role })
    .where(and(eq(projectMember.projectId, seeded.projectId), eq(projectMember.userId, rows.userId!)))
  await seeded.page.setViewportSize({ width: 1280, height: 900 })
  await seeded.page.goto(url(`/projects/${seeded.projectId}/settings?tab=members`), { waitUntil: 'hydration' })
  return seeded
}

// Someone the Owner already shares another project with.
async function colleague(name: string) {
  const person = await account(name)
  const [shared] = await database.insert(project).values({ ownerId: person.id, name: 'Garden club', prefix: uniquePrefix() }).returning({ id: project.id })
  extraProjects.push(shared!.id)
  await database.insert(projectMember).values([
    { projectId: shared!.id, userId: person.id, role: 'owner' },
    { projectId: shared!.id, userId: rows.userId!, role: 'member' }
  ])
  return person
}

const search = (page: Page) => page.locator('[data-member-search] input, input[data-member-search]').first()
const row = (page: Page, userId: string) => page.locator(`[data-member-row="${userId}"]`)

// The seeded cleanup removes the seeded account and project; the rest is removed here.
afterEach(async () => {
  for (const id of extraProjects.splice(0)) await database.delete(project).where(eq(project.id, id))
  for (const email of extraEmails.splice(0)) await database.delete(user).where(eq(user.email, email))
})

describe('project members', { timeout: 90000 }, async () => {
  await setupE2e()

  test('an Owner finds a colleague by part of the name, adds them with a role and removes them again', async () => {
    const { page, projectId } = await seed()
    const person = await colleague('Zora Zonneveld')

    await search(page).fill('zonne')
    const option = page.getByRole('option', { name: /Zora Zonneveld/ })
    await expect.poll(() => option.isVisible()).toBe(true)
    expect(await option.textContent()).toContain('in Garden club')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.locator('[data-member-new-role]').click()
    await page.getByRole('option', { name: /Viewer/ }).click()
    await page.locator('[data-member-add-submit]').click()

    await expect.poll(() => row(page, person.id).isVisible()).toBe(true)
    await expect.poll(() => roleOf(projectId, person.id)).toBe('viewer')
    expect(await row(page, person.id).locator('[data-member-email]').textContent()).toBe(person.email)

    await row(page, person.id).getByRole('button', { name: 'Remove Zora Zonneveld' }).click()
    await page.locator('[data-member-confirm]').click()
    await expect.poll(() => row(page, person.id).count()).toBe(0)
    expect(await roleOf(projectId, person.id)).toBeUndefined()
  })

  test('a stranger is found only by their full email address, otherwise the page offers an invite link', async () => {
    const { page, projectId } = await seed()
    const stranger = await account('Sam Stranger')

    await search(page).fill(stranger.email.slice(0, 12))
    await expect.poll(() => page.locator('[data-member-empty]').isVisible()).toBe(true)
    expect(await page.getByRole('link', { name: 'Create an invite link', exact: true }).getAttribute('href')).toContain('tab=invites')
    expect(await page.getByRole('option', { name: /Sam Stranger/ }).count()).toBe(0)

    await search(page).fill(stranger.email)
    await expect.poll(() => page.getByRole('option', { name: /Sam Stranger/ }).isVisible()).toBe(true)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.locator('[data-member-add-submit]').click()
    await expect.poll(() => roleOf(projectId, stranger.id)).toBe('member')
  })

  test('an Owner changes a role, and the last Owner can neither leave nor be demoted', async () => {
    const { page, projectId } = await seed()
    const person = await account('Rosa Roos')
    await database.insert(projectMember).values({ projectId, userId: person.id, role: 'member' })
    await reloadPage(page)

    const own = row(page, rows.userId!)
    await expect.poll(() => own.locator('[data-member-last-owner]').isVisible()).toBe(true)
    expect(await own.locator('[data-member-leave]').isDisabled()).toBe(true)
    expect(await own.locator('[data-member-role]').isDisabled()).toBe(true)

    await row(page, person.id).locator('[data-member-role]').click()
    await page.getByRole('option', { name: /Owner/ }).click()
    await expect.poll(() => roleOf(projectId, person.id)).toBe('owner')
    await expect.poll(() => own.locator('[data-member-last-owner]').count()).toBe(0)
    expect(await own.locator('[data-member-leave]').isDisabled()).toBe(false)
  })

  test('a Member sees no email addresses or controls, and leaving ends their access', async () => {
    const { page, projectId } = await seed('member')
    const owner = await account('Olga Owner')
    await database.insert(projectMember).values({ projectId, userId: owner.id, role: 'owner' })
    // Other specs' syncProjectOwners gives a project's owner_id an Owner row again, which would undo the leave below.
    await database.update(project).set({ ownerId: owner.id }).where(eq(project.id, projectId))
    extraProjects.push(projectId)
    await reloadPage(page)

    await expect.poll(() => row(page, owner.id).isVisible()).toBe(true)
    expect(await page.locator('[data-member-add]').count()).toBe(0)
    expect(await page.locator('[data-member-email]').count()).toBe(0)
    expect(await page.locator('[data-member-role]').count()).toBe(0)
    expect(await page.locator('[data-member-remove]').count()).toBe(0)
    expect(await row(page, owner.id).locator('[data-member-role-label]').textContent()).toContain('Owner')

    await row(page, rows.userId!).locator('[data-member-leave]').click()
    await page.locator('[data-member-confirm]').click()
    await page.waitForURL(u => u.pathname === '/')
    expect(await roleOf(projectId, rows.userId!)).toBeUndefined()
  })
})
