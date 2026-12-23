import { randomUUID } from 'node:crypto'

import { url } from '@nuxt/test-utils/e2e'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, test } from 'vitest'

import { project } from '~~/server/database/schema/project'
import { user } from '~~/server/database/schema/auth'
import { projectInvite } from '~~/server/database/schema/project-invite'
import { projectMember } from '~~/server/database/schema/project-member'
import { createInvite } from '~~/server/services/projects/invites'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { seedCardPage } from '~~/test/helpers/card-page'
import { openPage, waitForIdle } from '~~/test/helpers/page'

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

let visitorEmail: string | undefined
afterEach(async () => {
  if (visitorEmail) await database.delete(user).where(eq(user.email, visitorEmail))
  visitorEmail = undefined
})

async function seed(maxUses = 1) {
  const { page, projectId } = await seedCardPage(created => (rows = created))
  await database.update(project).set({ name: 'Secret Party' }).where(eq(project.id, projectId))
  const invite = await createInvite(database, rows.userId!, projectId, { role: 'member', expiresInDays: 7, maxUses })
  return { page, projectId, inviteId: invite!.id, path: invite!.path! }
}

describe('joining through an invite link', { timeout: 90000 }, async () => {
  await setupE2e()

  test('a visitor sees the invitation, registers, returns to it and joins only after choosing Join', async () => {
    const { projectId, inviteId, path } = await seed()
    const page = await openPage()
    await page.goto(url(path), { waitUntil: 'hydration' })

    await expect.poll(() => page.getByRole('heading', { name: 'Secret Party' }).isVisible()).toBe(true)
    expect(await page.getByText('Project Owner').isVisible()).toBe(true)
    expect(await page.getByText('Member', { exact: true }).isVisible()).toBe(true)

    await page.getByRole('link', { name: 'Create an account to join' }).click()
    await page.waitForURL(address => address.pathname === '/register' && address.searchParams.get('redirect') === path)
    visitorEmail = `${randomUUID()}@example.com`
    await page.getByLabel('Name').fill('Sanne Visser')
    await page.getByLabel('Email address').fill(visitorEmail)
    await page.getByLabel('Password').fill('confetti-test-password')
    await page.getByRole('button', { name: 'Create account' }).click()

    await page.waitForURL(`**${path}`)
    const join = page.getByRole('button', { name: 'Join Secret Party' })
    await expect.poll(() => join.isVisible()).toBe(true)
    // Having an account is not access: nothing is granted, and nothing is used, before Join.
    const [visitor] = await database.select({ id: user.id }).from(user).where(eq(user.email, visitorEmail))
    expect(await database.select().from(projectMember).where(eq(projectMember.userId, visitor!.id))).toEqual([])
    expect((await database.select().from(projectInvite).where(eq(projectInvite.id, inviteId)))[0]!.uses).toBe(0)

    await join.click()
    await page.waitForURL(`**/projects/${projectId}`)
    const [membership] = await database.select().from(projectMember).where(eq(projectMember.userId, visitor!.id))
    expect(membership).toMatchObject({ projectId, role: 'member' })
    expect((await database.select().from(projectInvite).where(eq(projectInvite.id, inviteId)))[0]!.uses).toBe(1)

    // The single-use link is gone for the next person, and says nothing about the project.
    const next = await openPage()
    await next.goto(url(path), { waitUntil: 'hydration' })
    await expect.poll(() => next.getByRole('heading', { name: 'This invite link has been used' }).isVisible()).toBe(true)
    expect(await next.getByText('Secret Party').count()).toBe(0)
  })

  test('someone already in the project keeps their role and the link stays unused', async () => {
    const { page, projectId, inviteId, path } = await seed(3)
    await page.goto(url(path), { waitUntil: 'hydration' })
    await expect.poll(() => page.getByText(/already a member/).isVisible()).toBe(true)
    await page.getByRole('link', { name: 'Open Secret Party' }).click()
    await page.waitForURL(`**/projects/${projectId}`)
    await waitForIdle(page)

    const [membership] = await database.select().from(projectMember).where(eq(projectMember.userId, rows.userId!))
    expect(membership!.role).toBe('owner')
    expect((await database.select().from(projectInvite).where(eq(projectInvite.id, inviteId)))[0]!.uses).toBe(0)
  })

  test('a link that does not exist says so without a project name', async () => {
    const page = await openPage()
    await page.goto(url('/join/not-a-real-link'), { waitUntil: 'hydration' })
    await expect.poll(() => page.getByRole('heading', { name: 'This invite link doesn\'t work' }).isVisible()).toBe(true)
  })
})
