import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'
import { database, registerCleanup } from '~~/test/e2e-cleanup'
import { user } from '~~/server/database/schema/auth'
import { pushSubscription } from '~~/server/database/schema/push'
import { setupE2e } from '~~/test/e2e'
import { createTestAccount, loginTestAccount } from '~~/test/fixtures/auth'
import { openPage, reloadPage, waitForIdle, type E2ePage } from '~~/test/helpers/page'

const emails: string[] = []

registerCleanup(() => ({ emails: emails.splice(0) }))

// A test browser has no push service: this stands in for one, and keeps its subscription across a reload.
const stubPush = (page: E2ePage, permission: NotificationPermission, endpoint: string) => page.addInitScript(({ permission, endpoint }) => {
  const subscription = {
    endpoint,
    toJSON: () => ({ endpoint, keys: { p256dh: 'p256dh', auth: 'auth' } }),
    unsubscribe: async () => {
      localStorage.removeItem('push')
      return true
    }
  }
  const registration = {
    pushManager: {
      getSubscription: async () => localStorage.getItem('push') ? subscription : null,
      subscribe: async () => {
        localStorage.setItem('push', 'on')
        return subscription
      }
    }
  }
  Object.defineProperty(window, 'Notification', { value: { permission, requestPermission: async () => permission === 'denied' ? 'denied' : 'granted' } })
  Object.defineProperty(navigator, 'serviceWorker', { value: { register: async () => registration, getRegistration: async () => registration, ready: Promise.resolve(registration) } })
}, { permission, endpoint })

async function signedIn(options?: Parameters<typeof openPage>[1]) {
  const person = await createTestAccount()
  emails.push(person.email)
  const page = await openPage('/login', options)
  await loginTestAccount(page, person)
  return { page, person }
}

const visit = (page: E2ePage) => page.goto(new URL('/account/notifications', page.url()).href, { waitUntil: 'hydration' })

const endpoints = async (email: string) => (await database.select({ endpoint: pushSubscription.endpoint }).from(pushSubscription)
  .innerJoin(user, eq(user.id, pushSubscription.userId))
  .where(eq(user.email, email))).map(row => row.endpoint).sort()

const endpoint = () => `https://push.example.com/${randomUUID()}`

describe('Notifications on the Account page', async () => {
  await setupE2e()

  test('turns notifications on for this browser, keeps them after a reload, and off again', { timeout: 30000 }, async () => {
    const { page, person } = await signedIn()
    const mine = endpoint()
    await stubPush(page, 'default', mine)
    await visit(page)

    const toggle = page.getByRole('switch', { name: 'Notify this browser about due reminders' })
    expect(await toggle.getAttribute('aria-checked')).toBe('false')
    await toggle.click()
    await waitForIdle(page)
    expect(await toggle.getAttribute('aria-checked')).toBe('true')
    expect(await endpoints(person.email)).toEqual([mine])

    await reloadPage(page)
    await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('true')
    expect(await page.getByText('On since').count()).toBe(1)
    expect(await page.getByText('Other browsers and phones').count()).toBe(0)

    await toggle.click()
    await waitForIdle(page)
    expect(await toggle.getAttribute('aria-checked')).toBe('false')
    expect(await endpoints(person.email)).toEqual([])
  })

  test('turns off a browser that was already removed elsewhere', { timeout: 30000 }, async () => {
    const { page } = await signedIn()
    await stubPush(page, 'default', endpoint())
    await visit(page)
    const toggle = page.getByRole('switch', { name: 'Notify this browser about due reminders' })
    await toggle.click()
    await waitForIdle(page)
    await page.evaluate(async () => {
      const { devices } = await (await fetch('/api/push')).json()
      await fetch(`/api/push/subscriptions/${devices[0].id}`, { method: 'DELETE' })
    })

    await toggle.click()
    await waitForIdle(page)
    expect(await toggle.getAttribute('aria-checked')).toBe('false')
    expect(await page.getByRole('alert').count()).toBe(0)
  })

  test('removes another device only after confirming', { timeout: 30000 }, async () => {
    const { page, person } = await signedIn()
    const other = endpoint()
    await page.evaluate(async endpoint => fetch('/api/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint, keys: { p256dh: 'p256dh', auth: 'auth' } })
    }), other)
    await stubPush(page, 'default', endpoint())
    await visit(page)

    const remove = page.getByRole('list', { name: 'Other browsers and phones' }).getByRole('button', { name: /^Remove / })
    await remove.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    expect(await endpoints(person.email)).toEqual([other])

    await remove.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click()
    // The open dialog hides the list from role queries, so wait for it to close first.
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await waitForIdle(page)
    expect(await remove.count()).toBe(0)
    expect(await endpoints(person.email)).toEqual([])
  })

  test('signing out stops notifications to this browser and keeps the others', { timeout: 30000 }, async () => {
    const { page, person } = await signedIn()
    const other = endpoint()
    await page.evaluate(async endpoint => fetch('/api/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint, keys: { p256dh: 'p256dh', auth: 'auth' } })
    }), other)
    await stubPush(page, 'default', endpoint())
    await visit(page)
    await page.getByRole('switch', { name: 'Notify this browser about due reminders' }).click()
    await waitForIdle(page)
    expect(await endpoints(person.email)).toHaveLength(2)

    await page.getByRole('button', { name: `Account menu, ${person.name}` }).click()
    await page.getByRole('menuitem', { name: 'Log out' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/login')
    expect(await endpoints(person.email)).toEqual([other])
  })

  test.each(['keeps', 'drops'])('a blocked browser that %s its subscription is not listed as another device', { timeout: 30000 }, async (subscription) => {
    const { page } = await signedIn()
    const mine = endpoint()
    await stubPush(page, 'default', mine)
    await visit(page)
    await page.getByRole('switch', { name: 'Notify this browser about due reminders' }).click()
    await waitForIdle(page)

    await stubPush(page, 'denied', mine)
    if (subscription === 'drops') await page.evaluate(() => localStorage.removeItem('push'))
    await reloadPage(page)

    await expect.poll(() => page.getByText('This browser blocks notifications from Confetti').isVisible()).toBe(true)
    expect(await page.getByText('Other browsers and phones').count()).toBe(0)
  })

  test('signs out when the server is slow to remove this browser', { timeout: 30000 }, async () => {
    const { page, person } = await signedIn()
    await stubPush(page, 'default', endpoint())
    await visit(page)
    await page.getByRole('switch', { name: 'Notify this browser about due reminders' }).click()
    await waitForIdle(page)
    // Never answered.
    await page.route('**/api/push/subscriptions/*', () => {})

    await page.getByRole('button', { name: `Account menu, ${person.name}` }).click()
    await page.getByRole('menuitem', { name: 'Log out' }).click()
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 8000 }).toBe('/login')
    expect(await page.evaluate(() => localStorage.getItem('push'))).toBeNull()
  })

  test('explains a blocked permission instead of offering the switch', { timeout: 30000 }, async () => {
    const { page } = await signedIn()
    await stubPush(page, 'denied', endpoint())
    await visit(page)

    await expect.poll(() => page.getByText('This browser blocks notifications from Confetti').isVisible()).toBe(true)
    expect(await page.getByRole('switch').count()).toBe(0)
  })

  test('says so when the browser cannot show notifications', { timeout: 30000 }, async () => {
    const { page } = await signedIn()
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, 'PushManager')
    })
    await visit(page)

    await expect.poll(() => page.getByText('This browser can’t show notifications').isVisible()).toBe(true)
    expect(await page.getByRole('switch').count()).toBe(0)
  })

  test('asks an iPhone to install the app first', { timeout: 30000 }, async () => {
    const { page } = await signedIn({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', viewport: { width: 390, height: 800 } })
    await visit(page)

    await expect.poll(() => page.getByText('Add Confetti to your home screen first').isVisible()).toBe(true)
    expect(await page.getByRole('switch').count()).toBe(0)
  })
})
