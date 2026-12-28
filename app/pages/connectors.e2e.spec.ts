import { url } from '@nuxt/test-utils/e2e'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'

import { user } from '#server/database/schema/auth'
import { connectedRepository } from '#server/database/schema/connected-repository'
import { projectMember } from '#server/database/schema/project-member'
import { setupE2e } from '~~/test/e2e'
import { type CreatedRows, database, registerCleanup } from '~~/test/e2e-cleanup'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { reserveAdministration, setAdministrator } from '~~/test/helpers/administration'
import { violations } from '~~/test/helpers/axe'
import { seedCardPage } from '~~/test/helpers/card-page'
import { type E2ePage, openPage, reloadPage, waitForIdle } from '~~/test/helpers/page'
import { uniquePrefix } from '~~/test/helpers/prefix'

await setupE2e()
reserveAdministration()

let rows: CreatedRows = {}
registerCleanup(() => {
  const taken = rows
  rows = {}
  return taken
})

/** Signs a new person in on their own page. */
async function person(name: string) {
  const account = await createTestAccount({ name })
  rows.emails = [...rows.emails ?? [], account.email]
  const [found] = await database.select({ id: user.id }).from(user).where(eq(user.email, account.email))
  const page = await openPage('/login')
  await loginTestAccount(page, account)
  return { page, id: found!.id }
}

const tabPath = (projectId: string) => `/projects/${projectId}/settings?tab=connector-fixture`

async function ownerPage() {
  const prefix = uniquePrefix()
  const { page, projectId } = await seedCardPage(created => (rows = { ...rows, ...created }), { prefix })
  await page.goto(url(`/projects/${projectId}/settings`), { waitUntil: 'hydration' })
  await page.getByRole('link', { name: 'Fixture' }).click()
  await page.getByRole('heading', { name: 'Fixture', level: 1 }).waitFor()
  await page.getByText('Saved: nothing').waitFor()
  return { page, projectId, prefix }
}

/** Counts the requests that run an action. */
function countActions(page: E2ePage) {
  const actions: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/connectors/fixture/actions/')) actions.push(request.url().split('/').at(-1)!)
  })
  return actions
}

async function expectAccessible(page: E2ePage) {
  for (const mode of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: mode, reducedMotion: 'reduce' })
    await page.locator(`html.${mode}`).waitFor({ state: 'attached' })
    await expect.poll(() => violations(page), { timeout: 10_000 }).toEqual([])
  }
}

describe('a page drawn from connector JSON', { timeout: 120_000 }, () => {
  test('settings has a tab that draws every primitive, in both themes and on a phone', async () => {
    const { page, prefix } = await ownerPage()
    const main = page.getByRole('main')

    await main.getByText('Shows everything a connector can draw.').waitFor()
    await main.getByText('Finished setups: none').waitFor()
    await main.getByRole('heading', { name: 'Items', exact: true }).waitFor()
    await main.getByText(`Item of ${prefix}`).waitFor()
    await main.getByText('Connected', { exact: true }).waitFor()
    const link = main.getByRole('link', { name: /^Manage/ })
    expect([await link.getAttribute('href'), await link.getAttribute('target')]).toEqual(['https://fixture.example/items/1', '_blank'])
    expect(await main.getByRole('button', { name: 'Not available' }).isDisabled()).toBe(true)
    const title = main.getByRole('textbox', { name: 'Title' })
    expect(await title.getAttribute('placeholder')).toBe('A title')
    await main.getByText('Shown to everyone.').waitFor()
    expect(await main.getByRole('textbox', { name: 'Address' }).inputValue()).toMatch(/^http.*\/cards\/<num>$/)
    const items = main.getByRole('group', { name: 'Which items' })
    expect(await items.getByRole('checkbox', { name: 'Item A' }).isChecked()).toBe(true)
    expect(await items.getByRole('checkbox', { name: 'Item B' }).isChecked()).toBe(false)
    expect(await main.getByRole('combobox', { name: 'Size' }).inputValue()).toBe('small')
    await main.getByRole('heading', { name: 'No history yet' }).waitFor()
    await main.getByText('Changes appear here.').waitFor()

    await expectAccessible(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    // A long value scrolls inside its own input.
    const wide = await main.evaluate(element => [...element.querySelectorAll('[data-connector-page], [data-connector-page] *')]
      .filter(node => node.tagName !== 'INPUT' && node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline' && !node.classList.contains('sr-only')).map(node => `${node.tagName}.${node.className}`))
    expect(wide).toEqual([])
    await main.getByRole('button', { name: 'Remove', exact: true }).click()
    await page.getByRole('dialog', { name: 'Remove this item?' }).waitFor()
    await expectAccessible(page)
  })

  test('a button sends the fields of its page, and a select runs its action when it changes', async () => {
    const { page } = await ownerPage()
    const main = page.getByRole('main')
    await main.getByRole('textbox', { name: 'Title' }).fill('Party')
    await main.getByRole('checkbox', { name: 'Item B' }).check()
    await main.getByRole('button', { name: 'Save', exact: true }).click()
    await main.getByText('Saved: {"title":"Party","items":["a","b"],"size":"small"}').waitFor()

    const actions = countActions(page)
    await main.getByRole('combobox', { name: 'Size' }).selectOption('large')
    await main.getByText('Saved: {"title":"Party","items":["a","b"],"size":"large"}').waitFor()
    await waitForIdle(page)
    expect(actions).toEqual(['save'])
    // What the connector returns is what is stored, also when it did not follow the choice.
    expect(await main.getByRole('combobox', { name: 'Size' }).inputValue()).toBe('small')
    expect(await main.getByRole('textbox', { name: 'Title' }).inputValue()).toBe('Party')
  })

  test('two fast clicks run the action once', async () => {
    const { page } = await ownerPage()
    const actions = countActions(page)
    await page.getByRole('main').getByRole('button', { name: 'Save', exact: true }).evaluate((button: HTMLElement) => {
      button.click()
      button.click()
    })
    await page.getByText('Saved: {').waitFor()
    await waitForIdle(page)
    expect(actions).toEqual(['save'])
  })

  test('a confirmation can be cancelled, and runs the action with its params', async () => {
    const { page } = await ownerPage()
    const actions = countActions(page)
    const remove = page.getByRole('main').getByRole('button', { name: 'Remove', exact: true })
    const dialog = page.getByRole('dialog', { name: 'Remove this item?' })
    await remove.click()
    await dialog.getByText('It can be added again.').waitFor()
    expect(await dialog.getByRole('button', { name: 'Remove item' }).evaluate(button => button === document.activeElement)).toBe(true)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    expect(actions).toEqual([])

    await remove.click()
    await dialog.getByRole('button', { name: 'Remove item' }).click()
    await page.getByText('Saved: removed 1').waitFor()
    await dialog.waitFor({ state: 'hidden' })
    expect(actions).toEqual(['remove'])
  })

  test('a dialog sends only its own fields, with Enter too', async () => {
    const { page } = await ownerPage()
    await page.getByRole('textbox', { name: 'Title' }).fill('Not in the dialog')
    await page.getByRole('button', { name: 'Add item' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add an item' })
    await dialog.getByText('Pick a name.').waitFor()
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Cake')
    await dialog.getByRole('textbox', { name: 'Name' }).press('Enter')
    const saved = page.getByText('Saved: {')
    await saved.waitFor()
    expect(await saved.innerText()).toBe('Saved: {"name":"Cake"}')
    await dialog.waitFor({ state: 'hidden' })
    // What was typed on the page is still there.
    expect(await page.getByRole('textbox', { name: 'Title' }).inputValue()).toBe('Not in the dialog')
  })

  test('a refused action says why and keeps what was typed', async () => {
    const { page } = await ownerPage()
    await page.getByRole('textbox', { name: 'Title' }).fill('Still here')
    await page.getByRole('button', { name: 'Fail' }).click()
    await page.getByRole('alert').filter({ hasText: 'The fixture refused this.' }).waitFor()
    await waitForIdle(page)
    expect(await page.getByRole('textbox', { name: 'Title' }).inputValue()).toBe('Still here')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Saved: {"title":"Still here"').waitFor()
    expect(await page.getByText('The fixture refused this.').count()).toBe(0)
  })

  test('an action can send the person to another site with a form', async () => {
    const { page } = await ownerPage()
    let sent: { method: string, body: URLSearchParams } | undefined
    await page.route('https://fixture.example/**', async (route) => {
      sent = { method: route.request().method(), body: new URLSearchParams(route.request().postData() ?? '') }
      await route.fulfill({ contentType: 'text/html', body: '<h1>Other site</h1>' })
    })
    await page.getByRole('button', { name: 'Set up' }).click()
    await page.getByRole('heading', { name: 'Other site' }).waitFor()
    expect(sent!.method).toBe('POST')
    expect(sent!.body.get('manifest')).toBe('{"name":"Confetti"}')

    await page.goto(url(`/api/connectors/fixture/callback?code=done&state=${encodeURIComponent(sent!.body.get('state')!)}`))
    await page.getByText('Finished setups: done').waitFor()
    expect(await page.getByText('didn’t finish the setup').count()).toBe(0)
    await page.goto(url(`/api/connectors/fixture/callback?code=refused&state=${encodeURIComponent(sent!.body.get('state')!)}`))
    await page.getByText('Fixture didn’t finish the setup. Start again.').waitFor()
  })

  test('coming back opens the dialog once, and connects what was chosen', async () => {
    const { page, projectId } = await ownerPage()
    let state = ''
    await page.route('https://fixture.example/**', async (route) => {
      state = new URLSearchParams(route.request().postData() ?? '').get('state')!
      await route.fulfill({ contentType: 'text/html', body: '<h1>Other site</h1>' })
    })
    await page.getByRole('button', { name: 'Set up' }).click()
    await page.getByRole('heading', { name: 'Other site' }).waitFor()
    const comeBack = () => page.goto(url(`/api/connectors/fixture/callback?code=choose&state=${encodeURIComponent(state)}`), { waitUntil: 'hydration' })

    await comeBack()
    const dialog = page.getByRole('dialog', { name: 'Choose repositories' })
    await dialog.waitFor()
    await expect.poll(() => new URL(page.url()).search).toBe('?tab=connector-fixture')
    await expectAccessible(page)
    // The connector still offers the dialog, but this is no return.
    await reloadPage(page)
    await page.getByText('Finished setups: choose').waitFor()
    await waitForIdle(page)
    expect(await dialog.count()).toBe(0)

    await comeBack()
    await dialog.getByRole('checkbox', { name: 'garlands' }).check()
    await dialog.getByRole('button', { name: 'Connect' }).click()
    await dialog.waitFor({ state: 'hidden' })
    const disconnect = page.getByRole('button', { name: 'Disconnect garlands' })
    await disconnect.waitFor()
    expect(await page.getByRole('button', { name: 'Disconnect balloons' }).count()).toBe(0)
    const connected = () => database.select({ name: connectedRepository.name, disconnectedAt: connectedRepository.disconnectedAt })
      .from(connectedRepository).where(eq(connectedRepository.projectId, projectId))
    expect(await connected()).toEqual([{ name: 'garlands', disconnectedAt: null }])

    await disconnect.click()
    await disconnect.waitFor({ state: 'detached' })
    expect(await connected()).toEqual([{ name: 'garlands', disconnectedAt: expect.any(Date) }])
  })

  test('the owner chooses where pull requests move cards, and it stays chosen', async () => {
    const { page } = await ownerPage()
    const merged = page.getByRole('combobox', { name: 'When a pull request is merged' })
    const chosen = () => merged.evaluate((select: HTMLSelectElement) => select.selectedOptions[0]!.textContent!.trim())
    await expect.poll(chosen).toBe('Do nothing')
    await merged.selectOption({ label: 'Done' })
    await waitForIdle(page)
    await reloadPage(page)
    await expect.poll(chosen).toBe('Done')
    expect(await page.getByRole('combobox', { name: 'When a pull request is opened' }).inputValue()).toBe('')
    await merged.selectOption({ label: 'Do nothing' })
    await waitForIdle(page)
    await reloadPage(page)
    await expect.poll(chosen).toBe('Do nothing')
  })

  test('the owner limits a rule to chosen statuses', async () => {
    const { page } = await ownerPage()
    const from = (statuses: string) => page.getByRole('button', { name: `When a pull request is opened, from ${statuses}` })
    await page.getByRole('combobox', { name: 'When a pull request is opened' }).selectOption({ label: 'In Progress' })
    await from('Any status').click()
    expect(await page.getByRole('checkbox', { name: 'Done' }).isDisabled()).toBe(true)
    await page.getByRole('checkbox', { name: 'To Do' }).check()
    await page.getByRole('checkbox', { name: 'In Progress' }).check()
    await waitForIdle(page)
    await reloadPage(page)
    await expect.poll(() => page.getByRole('button', { name: /opened, from/ }).getAttribute('aria-label')).toBe('When a pull request is opened, from To Do, In Progress')
  })

  test('the owner names the branches that a merge counts in', async () => {
    const { page } = await ownerPage()
    const into = page.getByRole('combobox', { name: 'Merged into' })
    const names = page.getByRole('textbox', { name: 'Branch names, separated by commas' })
    await page.getByRole('combobox', { name: 'When a pull request is merged' }).selectOption({ label: 'Done' })
    expect(await into.inputValue()).toBe('default')
    await into.selectOption({ label: 'These branches' })
    await names.fill(' main, release/* ,')
    await names.blur()
    await waitForIdle(page)
    await reloadPage(page)
    await expect.poll(() => names.inputValue()).toBe('main, release/*')
    expect(await into.inputValue()).toBe('named')
  })

  test('a save that finishes keeps the branch names being typed', async () => {
    const { page } = await ownerPage()
    const names = page.getByRole('textbox', { name: 'Branch names, separated by commas' })
    await page.getByRole('combobox', { name: 'When a pull request is merged' }).selectOption({ label: 'Done' })
    await waitForIdle(page)
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/pull-request-rules', async (route) => {
      await held
      await route.continue()
    })
    await page.getByRole('combobox', { name: 'Merged into' }).selectOption({ label: 'These branches' })
    await names.fill('main')
    release()
    await waitForIdle(page)
    expect(await names.inputValue()).toBe('main')
    await names.blur()
    await waitForIdle(page)
    await reloadPage(page)
    await expect.poll(() => names.inputValue()).toBe('main')
  })

  test('a value can be copied', async () => {
    const { page } = await ownerPage()
    await page.context().grantPermissions(['clipboard-write', 'clipboard-read'])
    await page.getByRole('button', { name: 'Copy Address' }).click()
    await page.getByRole('button', { name: 'Copied Address' }).waitFor()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.getByRole('textbox', { name: 'Address' }).inputValue())
  })

  test('a page that cannot be drawn shows an error block, and the other tabs keep working', async () => {
    const { page } = await ownerPage()
    await page.getByRole('button', { name: 'Break' }).click()
    const block = page.getByRole('alert').filter({ hasText: 'This page can’t be shown' })
    await block.waitFor()
    await page.getByRole('heading', { name: 'Fixture', level: 1 }).waitFor()
    await block.getByRole('button', { name: 'Try again' }).click()
    await waitForIdle(page)
    await block.waitFor()
    await page.getByRole('link', { name: 'General' }).click()
    await page.getByRole('heading', { name: 'General', level: 1 }).waitFor()
  })

  test('a viewer sees the page with its controls off', async () => {
    const { projectId } = await ownerPage()
    const viewer = await person('Vera Viewer')
    await database.insert(projectMember).values({ projectId, userId: viewer.id, role: 'viewer' })
    const { page } = viewer
    await page.goto(url(tabPath(projectId)), { waitUntil: 'hydration' })
    await page.getByText('Only the project owner can change this.').waitFor()
    for (const control of [page.getByRole('textbox', { name: 'Title' }), page.getByRole('checkbox', { name: 'Item A' }), page.getByRole('combobox', { name: 'Size' }), page.getByRole('combobox', { name: 'When a pull request is merged' }), page.getByRole('button', { name: 'Save', exact: true }), page.getByRole('button', { name: 'Remove', exact: true })]) {
      expect(await control.isDisabled()).toBe(true)
    }
  })

  test('administration has a menu with the connector, for administrators only', async () => {
    const admin = await person('Ada Connects')
    await setAdministrator(admin.id, true)
    const { page } = admin
    await page.goto(url('/admin'), { waitUntil: 'hydration' })
    const menu = page.getByRole('navigation', { name: 'Administration' })
    expect(await menu.getByRole('link').allInnerTexts()).toEqual(['Users', 'Appearance', 'Fixture'])
    expect(await menu.getByRole('link', { name: 'Users' }).getAttribute('aria-current')).toBe('page')
    await menu.getByRole('link', { name: 'Fixture' }).click()
    await page.getByText('Item of everyone').waitFor()
    expect(await menu.getByRole('link', { name: 'Fixture' }).getAttribute('aria-current')).toBe('page')
    await page.getByRole('textbox', { name: 'Title' }).fill('For all')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Saved: {"title":"For all"').waitFor()
    await expectAccessible(page)

    const other = await person('Bo Outside')
    await setAdministrator(other.id, false)
    await other.page.goto(url('/admin/connectors/fixture'), { waitUntil: 'hydration' })
    await other.page.getByRole('heading', { name: 'You don’t have access to Administration' }).waitFor()
    expect(await other.page.getByRole('navigation', { name: 'Administration' }).count()).toBe(0)
  })
})
