import { randomUUID } from 'node:crypto'

import { and, eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { user } from '~~/server/database/schema/auth'
import { connectedApp, connectedAppProject } from '~~/server/database/schema/connected-app'
import { project } from '~~/server/database/schema/project'
import { projectMember } from '~~/server/database/schema/project-member'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { createTestAccount } from '~~/test/fixtures/auth'
import { violations } from '~~/test/helpers/axe'
import { createOAuthApp, origin, redirectUri, signIn } from '~~/test/helpers/oauth'
import { type E2ePage, openPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { syncProjectOwners } from '~~/test/helpers/project-owners'

let rows: CreatedRows = {}
registerCleanup(() => {
  const created = rows
  rows = {}
  return created
})

/** A person who owns a project, and an app that asks for access. */
async function seed({ withProject = true } = {}) {
  const account = await createTestAccount({ name: 'Robin Host' })
  rows.email = account.email
  const [person] = await database.select().from(user).where(eq(user.email, account.email))
  rows.userId = person!.id
  const projectId = randomUUID()
  if (withProject) {
    rows.projectId = projectId
    await database.insert(project).values({ id: projectId, prefix: uniquePrefix(), name: 'Garden Party', ownerId: person!.id })
    await syncProjectOwners(database)
  }
  const app = await createOAuthApp()
  const setRole = (role: 'member' | 'viewer') => database.update(projectMember).set({ role })
    .where(and(eq(projectMember.projectId, projectId), eq(projectMember.userId, person!.id)))
  const stored = () => database.select({ read: connectedAppProject.read, write: connectedAppProject.write })
    .from(connectedAppProject).where(eq(connectedAppProject.projectId, projectId))
  return { account, projectId, app, setRole, stored }
}

/** Opens the app's sign-in link as a signed-in person. `calledBack` has the addresses the browser was sent to at the app. */
async function openConsent(seeded: Awaited<ReturnType<typeof seed>>, options?: Parameters<typeof openPage>[1]) {
  const page = await openPage(undefined, options)
  const { cookie } = await signIn(seeded.account)
  await page.context().addCookies(cookie.split('; ').map((pair) => {
    const at = pair.indexOf('=')
    return { name: pair.slice(0, at), value: pair.slice(at + 1), url: origin }
  }))
  const calledBack = await catchCallback(page)
  await page.goto(seeded.app.authorizeUrl(), { waitUntil: 'hydration' })
  return { page, calledBack }
}

async function catchCallback(page: E2ePage) {
  const calledBack: URL[] = []
  await page.route('https://app.example/**', (route) => {
    calledBack.push(new URL(route.request().url()))
    return route.fulfill({ contentType: 'text/html', body: 'Back at the app' })
  })
  return calledBack
}

const allow = (page: E2ePage) => page.getByRole('button', { name: 'Allow access' })
const box = (page: E2ePage, name: 'Read' | 'Write') => page.getByRole('group', { name: 'Garden Party' }).getByRole('checkbox', { name })

describe('the consent page', { timeout: 90000 }, async () => {
  await setupE2e()

  test('signing in from the link of the app leads to the consent page, with nothing ticked', async () => {
    const { account, app, stored } = await seed()
    const page = await openPage()
    const calledBack = await catchCallback(page)
    await page.goto(app.authorizeUrl(), { waitUntil: 'hydration' })
    await page.waitForURL(address => address.pathname === '/login')
    await page.getByLabel('Email address').fill(account.email)
    await page.getByLabel('Password').fill(account.password)
    await page.getByRole('button', { name: 'Log in', exact: true }).click()
    await page.waitForURL(address => address.pathname === '/oauth/consent')
    await waitForIdle(page)

    expect(await page.getByRole('heading', { level: 1 }).innerText()).toBe('Party Planner wants to access Confetti')
    expect(await page.getByText('· app.example').isVisible()).toBe(true)
    expect(await page.getByText(redirectUri, { exact: true }).isVisible()).toBe(true)
    expect(await page.getByText(`Signed in as ${account.email}.`).isVisible()).toBe(true)
    expect(await box(page, 'Read').isChecked()).toBe(false)
    expect(await box(page, 'Write').isChecked()).toBe(false)
    expect(await allow(page).isDisabled()).toBe(true)
    await page.keyboard.press('Enter')
    await waitForIdle(page)
    expect(calledBack).toEqual([])
    expect(await stored()).toEqual([])
  })

  test('allowing sends a code to the app once, and connecting again shows the current choices', async () => {
    const seeded = await seed()
    const { page, calledBack } = await openConsent(seeded)
    let answers = 0
    page.on('request', request => request.method() === 'POST' && request.url().endsWith('/api/oauth/consent') && answers++)

    await box(page, 'Read').click()
    await allow(page).dblclick()
    await expect.poll(() => calledBack.length).toBe(1)
    expect(`${calledBack[0]!.origin}${calledBack[0]!.pathname}`).toBe(redirectUri)
    expect(Object.fromEntries(calledBack[0]!.searchParams)).toMatchObject({ state: 'the-state', iss: origin, code: expect.any(String) })
    expect(answers).toBe(1)
    expect(await seeded.stored()).toEqual([{ read: true, write: false }])
    expect((await seeded.app.redeem(calledBack[0]!.href)).status).toBe(200)
    await page.waitForURL('https://app.example/**')

    await page.goto(seeded.app.authorizeUrl(), { waitUntil: 'hydration' })
    expect(await box(page, 'Read').isChecked()).toBe(true)
    expect(await box(page, 'Write').isChecked()).toBe(false)

    // Denying now, with the key on the button, changes nothing about that.
    await page.keyboard.press('Escape')
    await expect.poll(() => calledBack.length).toBe(2)
    expect(Object.fromEntries(calledBack[1]!.searchParams)).toMatchObject({ state: 'the-state', iss: origin, error: 'access_denied' })
    expect(calledBack[1]!.searchParams.has('code')).toBe(false)
    expect(await seeded.stored()).toEqual([{ read: true, write: false }])
  })

  test('a viewer cannot choose write', async () => {
    const seeded = await seed()
    await seeded.setRole('viewer')
    const { page } = await openConsent(seeded)
    const write = box(page, 'Write')
    expect(await write.isDisabled()).toBe(true)
    const reason = await write.getAttribute('aria-describedby')
    expect(await page.locator(`[id="${reason}"]`).innerText()).toBe('You’re a viewer, so write isn’t available')

    const person = await signIn(seeded.account)
    const query = await person.openConsent(seeded.app.authorizeUrl())
    const forged = await person.decide({ query, accept: true, projects: [{ projectId: seeded.projectId, read: true, write: true }] })
    expect(forged.status).toBe(403)
    expect(await seeded.stored()).toEqual([])
  })

  test('a role that was lowered after the page opened stores nothing and says so', async () => {
    const seeded = await seed()
    const { page, calledBack } = await openConsent(seeded)
    await box(page, 'Read').click()
    await box(page, 'Write').click()
    await seeded.setRole('viewer')
    await allow(page).click()

    await expect.poll(() => page.getByRole('alert').getByText('Your access to a project changed').isVisible()).toBe(true)
    await waitForIdle(page)
    expect(await seeded.stored()).toEqual([])
    expect(calledBack).toEqual([])
    expect(await box(page, 'Read').isChecked()).toBe(true)
    expect(await box(page, 'Write').isChecked()).toBe(false)
    expect(await box(page, 'Write').isDisabled()).toBe(true)

    await allow(page).click()
    await expect.poll(() => calledBack.length).toBe(1)
    expect(await seeded.stored()).toEqual([{ read: true, write: false }])
  })

  test('a changed request is explained and never leaves Confetti', async () => {
    const seeded = await seed()
    const { page, calledBack } = await openConsent(seeded)
    const changed = new URL(page.url())
    changed.searchParams.set('redirect_uri', 'https://app.example/elsewhere')
    await page.goto(changed.href, { waitUntil: 'hydration' })
    expect(await page.getByRole('heading', { level: 1 }).innerText()).toBe('This sign-in request doesn’t work')
    expect(await page.getByRole('link', { name: 'Go to Confetti' }).getAttribute('href')).toBe('/')
    expect(await page.getByRole('button', { name: 'Deny' }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await waitForIdle(page)
    expect(calledBack).toEqual([])
    expect(await violations(page)).toEqual([])
  })

  test('someone without projects can let an app create them, and take that back', async () => {
    const seeded = await seed({ withProject: false })
    const { page, calledBack } = await openConsent(seeded)
    const permission = page.getByRole('checkbox', { name: 'Create new projects' })
    const stored = () => database.select({ canCreateProjects: connectedApp.canCreateProjects })
      .from(connectedApp).where(eq(connectedApp.userId, rows.userId!))
    expect(await page.getByRole('checkbox').count()).toBe(1)
    expect(await permission.isChecked()).toBe(false)
    expect(await allow(page).isDisabled()).toBe(true)
    expect(await violations(page)).toEqual([])

    await permission.check()
    await allow(page).click()
    await expect.poll(() => calledBack.length).toBe(1)
    expect(calledBack[0]!.searchParams.has('code')).toBe(true)
    expect(await stored()).toEqual([{ canCreateProjects: true }])
    // The redirect to the app is still loading; navigating away during it destroys the page's context.
    await page.waitForURL('https://app.example/**')

    // Connecting again shows the choice, and allowing without it takes it away.
    const projectId = randomUUID()
    rows.projectId = projectId
    await database.insert(project).values({ id: projectId, prefix: uniquePrefix(), name: 'Garden Party', ownerId: rows.userId! })
    await syncProjectOwners(database)
    await page.goto(seeded.app.authorizeUrl(), { waitUntil: 'hydration' })
    expect(await permission.isChecked()).toBe(true)
    await permission.uncheck()
    expect(await allow(page).isDisabled()).toBe(true)
    await box(page, 'Read').click()
    await allow(page).click()
    await expect.poll(() => calledBack.length).toBe(2)
    expect(await stored()).toEqual([{ canCreateProjects: false }])
  })

  test('another site cannot answer for the person or show the page in a frame', async () => {
    const seeded = await seed()
    const person = await signIn(seeded.account)
    const query = await person.openConsent(seeded.app.authorizeUrl())
    const decision = { query, accept: true as const, projects: [{ projectId: seeded.projectId, read: true, write: false }] }
    expect((await person.decide(decision, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await person.decide(decision, {})).status).toBe(403)
    // Without a session nobody can answer, and an API token is no session: that keeps agents out.
    expect((await person.decide(decision, { origin, cookie: '', authorization: `Bearer cft_${'a'.repeat(43)}` })).status).toBe(401)
    expect(await seeded.stored()).toEqual([])

    const response = await fetch(`${origin}/oauth/consent?${query}`, { headers: { cookie: person.cookie } })
    expect(response.headers.get('content-security-policy')).toBe('frame-ancestors \'none\'')
  })

  test.each(['light', 'dark'] as const)('has no axe violations and fits a phone in %s mode', async (colorScheme) => {
    const { page } = await openConsent(await seed(), { colorScheme, viewport: { width: 390, height: 844 } })
    expect(await violations(page)).toEqual([])
    await box(page, 'Read').click()
    // The colours of the button fade in once it can be pressed.
    await expect.poll(() => violations(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    // Read and Write stay next to each other.
    expect((await box(page, 'Read').boundingBox())!.y).toBe((await box(page, 'Write').boundingBox())!.y)
  })
})
