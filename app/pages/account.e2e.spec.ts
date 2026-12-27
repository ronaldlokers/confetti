import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { project } from '#server/database/schema/project'
import { projectMember } from '#server/database/schema/project-member'
import { lookupConnectedApp, saveConnectedApp } from '#server/services/oauth/connected-apps'
import { createDefaultSections } from '#server/services/projects/sections'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup, type CreatedRows } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { mcpSetup } from '~~/app/utils/mcp-setup'
import { createOAuthApp, resource } from '~~/test/helpers/oauth'
import { openPage, reloadPage } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'
import { removeProjectOwner, syncProjectOwners } from '~~/test/helpers/project-owners'

const prefix = uniquePrefix()

let rows: CreatedRows = {}
registerCleanup(() => {
  const created = rows
  rows = {}
  return created
})

await setupE2e()

async function open(path: string) {
  const page = await openPage('/login')
  const account = await createTestAccount()
  rows.email = account.email
  await loginTestAccount(page, account)
  const [owner] = await database.select().from(user).where(eq(user.email, account.email))
  rows.userId = owner!.id
  rows.projectId = randomUUID()
  await database.insert(project).values({ id: rows.projectId, ownerId: owner!.id, name: 'Field Guide', prefix })
  await syncProjectOwners(database)
  await createDefaultSections(database, rows.projectId)
  const url = new URL(path, page.url()).href
  await page.goto(url, { waitUntil: 'hydration' })
  page.setDefaultTimeout(5000)
  return { page, account, base: new URL('/api/v1/', url).href }
}

test('updates the display name in the menus and activity and navigates account links by keyboard', { timeout: 30000 }, async () => {
  const { page, account, base } = await open('/')
  const response = await page.request.post(base + `projects/${rows.projectId}/cards`, { data: { title: 'First issue' } })
  expect(response.status()).toBe(201)
  expect(await page.getByRole('link', { name: 'API tokens' }).count()).toBe(0)
  await page.getByRole('button', { name: `Account menu, ${account.name}` }).press('Enter')
  expect(await page.getByRole('menuitem', { name: 'API tokens' }).count()).toBe(0)
  await page.getByRole('menuitem', { name: 'Account' }).press('Enter')
  const nav = page.getByRole('navigation', { name: 'Account' })
  await nav.waitFor()
  expect(await nav.locator('[aria-current=page]').innerText()).toBe('Profile')
  for (const theme of ['Dark', 'Light']) {
    const button = page.getByRole('button', { name: theme, exact: true })
    await button.click()
    await expect.poll(() => button.getAttribute('aria-pressed')).toBe('true')
    expect(await page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme === 'Dark')
  }
  const appearance = await page.getByText('Appearance', { exact: true }).boundingBox()
  const shortcuts = await page.getByText('Single-key shortcuts', { exact: true }).boundingBox()
  expect(shortcuts?.x).toBe(appearance?.x)
  const email = page.getByLabel('Email address')
  expect(await email.inputValue()).toBe(account.email)
  expect(await email.isEditable()).toBe(false)
  const field = page.getByLabel('Display name')
  // As tall as the fields in project settings.
  expect((await field.boundingBox())?.height).toBe(38)
  expect((await email.boundingBox())?.height).toBe(38)
  expect(await field.getAttribute('aria-invalid')).not.toBe('true')
  await field.fill('   ')
  await field.press('Enter')
  await page.getByText('Enter a name between 1 and 100 characters.').waitFor()
  expect(await field.getAttribute('aria-invalid')).toBe('true')
  await field.fill('  New Name  ')
  await page.getByRole('button', { name: 'Save changes' }).click()
  const menu = page.getByRole('button', { name: 'New Name' })
  await menu.waitFor()
  const events = await page.request.get(base + `cards/${prefix}-1/events`)
  expect(await events.json()).toMatchObject([{ actor: { name: 'New Name' } }])
  await nav.getByRole('link', { name: 'API tokens' }).press('Enter')
  await expect.poll(() => nav.locator('[aria-current=page]').innerText()).toBe('API tokens')
  await menu.click()
  await page.getByRole('menuitem', { name: 'Account' }).click()
  await field.waitFor()
  expect(await field.inputValue()).toBe('New Name')
})

test('saves a light and a dark theme on the account and paints the page with them', { timeout: 30000 }, async () => {
  const { page, account } = await open('/account')
  const html = page.locator('html')
  const saved = async () => (await database.select().from(user).where(eq(user.email, account.email)))[0]!
  const canvas = () => html.evaluate(el => getComputedStyle(el).getPropertyValue('--ui-bg').trim())
  const themeColor = () => page.locator('meta[name=theme-color]').getAttribute('content')
  const lightThemes = page.getByRole('group', { name: 'Light theme' })
  const darkThemes = page.getByRole('group', { name: 'Dark theme' })

  await darkThemes.getByText('Colour-blind friendly').waitFor()
  await darkThemes.getByRole('button', { name: 'Dracula' }).click()
  await expect.poll(() => html.getAttribute('data-dark-theme')).toBe('dracula')
  await expect.poll(canvas).toBe('#282a36')
  await expect.poll(themeColor).toBe('#282a36')
  expect(await page.getByRole('button', { name: 'Dark', exact: true }).getAttribute('aria-pressed')).toBe('true')
  await lightThemes.getByRole('button', { name: 'Nord Light' }).click()
  await expect.poll(canvas).toBe('#eceff4')
  expect(await saved()).toMatchObject({ lightTheme: 'nord-light', darkTheme: 'dracula' })

  // System swaps between the two as the device does.
  await page.getByRole('button', { name: 'System' }).click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(canvas).toBe('#282a36')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(canvas).toBe('#eceff4')

  // The server puts them on the page, so nothing flashes.
  const served = await (await page.request.get(page.url())).text()
  expect(served.match(/<html[^>]*>/)![0]).toContain('data-dark-theme="dracula"')

  expect(await page.getByRole('button', { name: 'Use the default' }).count()).toBe(2)
  await page.getByRole('button', { name: 'Use the default' }).first().click()
  await expect.poll(() => html.getAttribute('data-light-theme')).toBeNull()
  await expect.poll(canvas).toBe('#fffdf8')
  expect(await saved()).toMatchObject({ lightTheme: null, darkTheme: 'dracula' })

  const refused = await page.request.post(new URL('/api/auth/update-user', page.url()).href, {
    headers: { origin: new URL(page.url()).origin }, data: { lightTheme: 'dracula' }
  })
  expect(refused.status()).toBe(400)

  await page.getByRole('button', { name: `Account menu, ${account.name}` }).click()
  await page.getByRole('menuitem', { name: 'Log out' }).click()
  await expect.poll(() => html.getAttribute('data-dark-theme')).not.toBe('dracula')

  // The API reference brings its own colours, so no theme applies there.
  await loginTestAccount(page, account)
  const docs = await (await page.request.get(new URL('/docs/api', page.url()).href)).text()
  expect(docs.match(/<html[^>]*>/)![0]).not.toContain('data-dark-theme')
})

test('gives every page its own browser title', { timeout: 60000 }, async () => {
  const signedOut = await openPage('/login')
  await expect.poll(() => signedOut.title()).toBe('Log in | Confetti')
  await signedOut.goto(new URL('/register', signedOut.url()).href, { waitUntil: 'hydration' })
  await expect.poll(() => signedOut.title()).toBe('Create your account | Confetti')
  const { page } = await open('/')
  await expect.poll(() => page.title()).toBe('Projects | Confetti')
  const project = `/projects/${rows.projectId}`
  for (const [path, title] of [
    ['/projects/new', 'New project'],
    ['/account', 'Profile'],
    ['/account/tokens', 'API tokens'],
    ['/account/apps', 'Connected apps'],
    [project, 'Field Guide'],
    [`${project}/backlog`, 'Backlog · Field Guide'],
    [`${project}/board`, 'Board · Field Guide'],
    [`${project}/epics`, 'Epics · Field Guide']
  ] as const) {
    await page.goto(new URL(path, page.url()).href, { waitUntil: 'hydration' })
    await expect.poll(() => page.title(), { message: path }).toBe(`${title} | Confetti`)
  }
})

test('creates a scoped token, shows the secret once and confirms revocation', { timeout: 30000 }, async () => {
  const { page, base } = await open('/account/tokens')
  await page.context().grantPermissions(['clipboard-write', 'clipboard-read'])
  expect(await page.getByRole('main').getByRole('link', { name: 'API reference' }).getAttribute('href')).toBe('/docs/api')
  await page.getByRole('button', { name: 'New token' }).click()
  const dialog = page.getByRole('dialog')
  const expiration = dialog.getByRole('combobox')
  expect(await expiration.inputValue()).toBe('90')
  expect(await expiration.locator('option').allTextContents()).toEqual(['7 days', '30 days', '90 days', '180 days', '1 year', 'Custom date'])
  await dialog.getByLabel('Token name').fill('Reports')
  const create = dialog.getByRole('button', { name: 'Create token' })
  expect(await create.isDisabled()).toBe(true)
  await dialog.getByRole('checkbox', { name: 'Read Field Guide' }).check()
  await expiration.selectOption('custom')
  const future = new Date().getFullYear() + 2 + '-06-01'
  await dialog.getByLabel('Expiration date').fill(future)
  await create.click()
  const secret = await dialog.getByRole('textbox', { name: 'Token created' }).inputValue()
  expect(secret.startsWith('cft_')).toBe(true)
  // A new tab, so the secret stays on screen.
  const reference = dialog.getByRole('link', { name: 'API reference' })
  expect(await reference.getAttribute('href')).toBe('/docs/api')
  expect(await reference.getAttribute('target')).toBe('_blank')
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await page.getByRole('button', { name: 'Copied', exact: true }).waitFor()
  expect(await page.evaluate(async value => await navigator.clipboard.readText() === value, secret)).toBe(true)

  // Each client gets this instance's address and the new token, ready to paste.
  const address = new URL('/mcp', page.url()).href
  expect(await dialog.getByLabel('MCP address', { exact: true }).inputValue()).toBe(address)
  const setup = mcpSetup(address, secret)
  for (const [client, blocks] of [['Claude Code', setup.claudeCode], ['Codex', setup.codex], ['Cursor', setup.cursor]] as const) {
    await dialog.getByRole('button', { name: client, exact: true }).click()
    await expect.poll(() => dialog.locator('[data-mcp-code]').allTextContents()).toEqual(blocks.map(block => block.code))
    for (const { id, code } of blocks) {
      await dialog.locator(`[data-mcp-copy="${id}"]`).click()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(code)
    }
  }
  await dialog.getByRole('button', { name: 'Copy MCP address' }).click()
  await dialog.getByRole('button', { name: 'Copied MCP address' }).waitFor()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address)
  await dialog.getByRole('button', { name: 'I’ve saved it' }).click()
  await dialog.waitFor({ state: 'detached' })
  const table = page.getByRole('table')
  await table.getByText('Field Guide').waitFor()
  expect(await table.getByText('Read', { exact: true }).count()).toBe(1)
  expect(await page.getByRole('textbox', { name: 'Token created' }).count()).toBe(0)
  expect((await page.locator('body').innerText()).includes(secret.slice(0, 12))).toBe(false)
  const [created] = await (await page.request.get(base + 'tokens')).json()
  expect(Date.parse(created.expiresAt)).toBeGreaterThan(Date.now() + 365 * 86400000)
  const headers = { authorization: `Bearer ${secret}` }
  expect((await page.request.get(base + 'projects', { headers })).status()).toBe(200)
  await reloadPage(page)
  await page.getByRole('table').getByText('Reports', { exact: true }).waitFor()
  expect((await page.content()).includes(secret)).toBe(false)
  await page.getByRole('button', { name: 'Revoke' }).click()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await dialog.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Revoke' }).click()
  await dialog.getByRole('button', { name: 'Revoke' }).click()
  const empty = page.getByText('No API tokens', { exact: true })
  await empty.waitFor()
  await reloadPage(page)
  await empty.waitFor()
  expect(await table.count()).toBe(0)
  expect((await page.request.get(base + 'projects', { headers })).status()).toBe(401)
})

test('only sessions can manage their own tokens and metadata never includes credentials', { timeout: 30000 }, async () => {
  const { page, base } = await open('/account')
  const api = page.request
  const url = base + 'tokens'
  const projectId = rows.projectId!
  const data = {
    name: 'Reports',
    expiresAt: new Date(Date.now() + 730 * 86400000).toISOString(),
    projects: [{ projectId, read: true, write: false }]
  }
  expect((await fetch(url)).status).toBe(401)
  const invalid = await api.post(new URL('/api/auth/update-user', base).href, {
    headers: { origin: new URL(base).origin }, data: { name: '  ' }
  })
  expect(invalid.status()).toBe(400)
  for (const changes of [
    { name: ' ' }, { expiresAt: undefined }, { expiresAt: 'bad' }, { expiresAt: new Date(0).toISOString() },
    { projects: [] }, { projects: [{ projectId, read: false, write: false }] }
  ]) {
    expect((await api.post(url, { data: { ...data, ...changes } })).status()).toBe(400)
  }
  const created = await api.post(url, { data })
  expect(created.status()).toBe(201)
  expect(created.headers()['cache-control']).toContain('no-store')
  const { id, secret } = await created.json()
  const headers = { authorization: `Bearer ${secret}` }
  expect((await api.get(url, { headers })).status()).toBe(403)
  expect((await api.post(url, { headers, data })).status()).toBe(403)
  expect((await api.delete(url + '/' + id, { headers })).status()).toBe(403)
  expect((await api.get(base + 'projects', { headers })).status()).toBe(200)
  const list = await api.get(url)
  expect(list.headers()['cache-control']).toContain('no-store')
  expect(await list.json()).toEqual([{
    id, name: data.name, expiresAt: data.expiresAt, prefix: secret.slice(0, 12),
    createdAt: expect.any(String), lastUsedAt: expect.any(String), revokedAt: null, canCreateProjects: false,
    projects: [{ ...data.projects[0], prefix, name: 'Field Guide', role: 'owner', access: { read: true, write: false } }]
  }])
  const other = await createTestAccount()
  try {
    await loginTestAccount(page, other)
    expect(await (await api.get(url)).json()).toEqual([])
    expect((await api.post(url, { data })).status()).toBe(404)
    expect((await api.delete(url + '/' + id)).status()).toBe(404)
    expect((await api.get(base + 'projects', { headers })).status()).toBe(200)
  } finally {
    await database.delete(user).where(eq(user.email, other.email))
  }
})

test('someone without projects issues a token that may create them', { timeout: 30000 }, async () => {
  const { page, base } = await open('/account/tokens')
  await database.delete(project).where(eq(project.id, rows.projectId!))
  await reloadPage(page)
  await page.getByRole('button', { name: 'New token' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Token name').fill('Party starter')
  const create = dialog.getByRole('button', { name: 'Create token' })
  const permission = dialog.getByRole('checkbox', { name: 'Create new projects' })
  expect(await dialog.getByRole('checkbox').count()).toBe(1)
  expect(await permission.isChecked()).toBe(false)
  expect(await create.isDisabled()).toBe(true)
  await permission.check()
  await create.click()
  const secret = await dialog.getByRole('textbox', { name: 'Token created' }).inputValue()
  await dialog.getByRole('button', { name: 'I’ve saved it' }).click()
  await dialog.waitFor({ state: 'detached' })
  const table = page.getByRole('table')
  await table.getByText('Create projects', { exact: true }).waitFor()
  expect(await table.getByText('Write', { exact: true }).count()).toBe(0)

  const response = await fetch(base + 'projects', {
    method: 'POST',
    headers: { 'authorization': `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Housewarming', prefix: uniquePrefix() })
  })
  expect(response.status).toBe(201)
  await reloadPage(page)
  await table.getByText('Housewarming').waitFor()
  for (const text of ['Read', 'Write', 'Create projects']) {
    expect(await table.getByText(text, { exact: true }).count(), text).toBe(1)
  }
})

test('issues tokens with each preset expiration', { timeout: 30000 }, async () => {
  const { page } = await open('/account/tokens')
  const dialog = page.getByRole('dialog')
  for (const preset of ['90', '7', '30', '180', 'year']) {
    await page.getByRole('button', { name: 'New token' }).click()
    await dialog.getByLabel('Token name').fill('Preset ' + preset)
    await dialog.getByRole('checkbox', { name: 'Read Field Guide' }).check()
    if (preset !== '90') await dialog.getByRole('combobox').selectOption(preset)
    const request = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/v1/tokens'))
    await dialog.getByRole('button', { name: 'Create token' }).click()
    const days = (Date.parse((await request).postDataJSON().expiresAt) - Date.now()) / 86400000
    if (preset === 'year') expect([365, 366]).toContain(Math.round(days))
    else expect(Math.round(days)).toBe(Number(preset))
    await dialog.getByRole('button', { name: 'I’ve saved it' }).click()
    await dialog.waitFor({ state: 'detached' })
  }
})

test('shows the address for apps, or why there is none', async () => {
  const { page } = await open('/account')
  await page.context().grantPermissions(['clipboard-write', 'clipboard-read'])
  await page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Connected apps' }).click()
  await page.getByRole('heading', { name: 'No connected apps' }).waitFor()
  expect(await page.getByLabel('MCP address').inputValue()).toBe(resource)
  await page.getByRole('button', { name: 'Copy' }).click()
  await page.getByRole('button', { name: 'Copied' }).waitFor()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(resource)

  await page.route('**/api/oauth/apps', route => route.fulfill({ json: { address: null, apps: [] } }))
  await reloadPage(page)
  await page.getByRole('heading', { name: 'Apps can’t connect here yet' }).waitFor()
  expect(await page.getByLabel('MCP address').count()).toBe(0)
  await page.getByRole('link', { name: 'Go to API tokens' }).click()
  await page.getByRole('heading', { name: 'API tokens' }).waitFor()
})

test('lists connected apps with what they can do now and revokes one', async () => {
  const { page } = await open('/account')
  const [personId, projectId] = [rows.userId!, rows.projectId!]
  const [planner, other] = [await createOAuthApp(), await createOAuthApp()]
  const access = [{ projectId, read: true, write: true }]
  await saveConnectedApp(database, personId, other.clientId, access)
  await saveConnectedApp(database, personId, planner.clientId, access, true)
  const lookup = ({ clientId }: typeof planner) => lookupConnectedApp(database, personId, clientId, Date.now() / 1000)
  await lookup(planner)

  await page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Connected apps' }).click()
  // The latest connection comes first.
  const app = page.getByRole('list', { name: 'Connected apps' }).locator('> li').first()
  await app.getByText('last used just now').waitFor()
  await app.getByText('app.example', { exact: true }).waitFor()
  const projects = app.getByRole('list', { name: 'What Party Planner can do' })
  expect((await projects.innerText()).split('\n')).toEqual([prefix, 'Field Guide', 'read', 'write', 'create projects'])

  const membership = and(eq(projectMember.projectId, projectId), eq(projectMember.userId, personId))
  await database.update(projectMember).set({ role: 'viewer' }).where(membership)
  await reloadPage(page)
  await projects.getByText('Limited by your role: Viewer').waitFor()
  expect(await projects.getByText('write', { exact: true }).count()).toBe(0)
  rows.emails = [await removeProjectOwner(database, projectId, personId)]
  await reloadPage(page)
  await projects.getByText('No access: you are not in this project').waitFor()
  expect(await projects.getByText('Field Guide').count()).toBe(0)

  const revoke = page.getByRole('button', { name: 'Revoke Party Planner' })
  const dialog = page.getByRole('dialog', { name: 'Revoke Party Planner’s access?' })
  await revoke.first().click()
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  // The page behind the dialog is hidden from roles until the dialog is fully gone.
  await expect.poll(() => revoke.count()).toBe(2)

  await page.route('**/api/oauth/apps/*', route => route.fulfill({ status: 500 }), { times: 1 })
  await revoke.first().click()
  const confirm = dialog.getByRole('button', { name: 'Revoke' })
  await expect.poll(() => confirm.evaluate(el => el === document.activeElement)).toBe(true)
  await page.keyboard.press('Enter')
  await dialog.getByRole('alert').getByText('Could not revoke access. Try again.').waitFor()
  await confirm.click()
  await dialog.waitFor({ state: 'detached' })
  await expect.poll(() => revoke.count()).toBe(1)
  expect(await lookup(planner)).toBeUndefined()
  expect(await lookup(other)).toBeDefined()
})
