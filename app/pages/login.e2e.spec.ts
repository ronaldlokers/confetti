import { randomUUID } from 'node:crypto'
import { env } from 'node:process'
import type { Locator } from 'playwright-core'
import { createPage, waitForHydration } from '@nuxt/test-utils/e2e'
import { setupE2e } from '~~/test/e2e'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import { createDatabase } from '~~/server/database'
import { user } from '~~/server/database/schema/auth'
import { createTestAccount } from '~~/test/fixtures/auth'

const databaseUrl = env.NUXT_DATABASE_URL

if (!databaseUrl) {
  throw new Error('NUXT_DATABASE_URL is required for E2E tests')
}

if (new URL(databaseUrl).pathname !== '/confetti_test') {
  throw new Error('E2E tests require the confetti_test database')
}

const database = createDatabase(databaseUrl)
let registeredEmail: string | undefined

afterEach(async () => {
  const email = registeredEmail
  registeredEmail = undefined

  if (email) {
    await database.delete(user).where(eq(user.email, email))
  }
})

afterAll(async () => {
  await database.$client.end()
})

describe('login page', async () => {
  await setupE2e()

  test('validates the login form', async () => {
    const page = await createPage('/login')

    await page.getByRole('button', {
      name: 'Log in'
    }).click()

    await expect.poll(
      () => page.getByText('Enter a valid email address.').isVisible()
    ).toBe(true)

    await expect.poll(
      () => page.getByText('Use at least 8 characters.').isVisible()
    ).toBe(true)
  })

  test('shows a generic error for invalid credentials', async () => {
    const page = await createPage('/login')

    await page.getByLabel('Email address').fill(`${randomUUID()}@example.com`)
    await page.getByLabel('Password').fill('incorrect-password')
    await page.getByRole('button', { name: 'Log in' }).click()

    await expect.poll(
      () => page.getByRole('alert').textContent()
    ).toContain('Incorrect email address or password.')

    expect(new URL(page.url()).pathname).toBe('/login')
  })

  test('logs in and starts a session', async () => {
    const page = await createPage('/login')
    const account = await createTestAccount({ name: 'Confetti User' })
    registeredEmail = account.email

    await page.getByLabel('Email address').fill(account.email)
    await page.getByLabel('Password').fill(account.password)

    await page.getByRole('button', {
      name: 'Log in'
    }).click()

    await expect.poll(
      () => new URL(page.url()).pathname
    ).toBe('/')

    const session = await page.evaluate(async () => {
      const response = await fetch('/api/auth/get-session')
      return response.json()
    })

    expect(session).toMatchObject({
      user: {
        name: account.name,
        email: account.email
      }
    })

    await page.getByRole('button', { name: account.name }).click()
    const logOut = page.getByRole('menuitem', { name: 'Log out' })
    await expect.poll(() => logOut.isVisible()).toBe(true)
    await logOut.click()

    await expect.poll(async () => {
      return page.evaluate(async () => {
        const response = await fetch('/api/auth/get-session')
        return response.json()
      })
    }).toBeNull()

    await expect.poll(() => new URL(page.url()).pathname).toBe('/login')

    await expect.poll(
      () => page.getByRole('heading', { name: 'Log in' }).isVisible()
    ).toBe(true)
  })

  test('switches between log in and register from the card', async () => {
    const page = await createPage('/login')
    await waitForHydration(page, '/login', 'hydration')
    const switcher = page.getByRole('navigation', { name: 'Account' })
    const logIn = switcher.getByRole('link', { name: 'Log in' })
    const register = switcher.getByRole('link', { name: 'Register' })

    await expect.poll(() => logIn.getAttribute('aria-current')).toBe('page')
    expect(await register.getAttribute('aria-current')).toBeNull()

    await register.focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => new URL(page.url()).pathname).toBe('/register')
    await waitForHydration(page, '/register', 'hydration')
    await expect.poll(() => register.getAttribute('aria-current')).toBe('page')
    expect(await logIn.getAttribute('aria-current')).toBeNull()

    await logIn.click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/login')
  })

  test('links to registration from "New here?"', async () => {
    const page = await createPage('/login')
    await waitForHydration(page, '/login', 'hydration')
    await expect.poll(() => page.getByText('New here?').isVisible()).toBe(true)
    await page.getByRole('link', { name: 'Create an account' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/register')
  })

  test('shows a centred, branded card without a forgot password link', async () => {
    const page = await createPage('/login')
    await page.setViewportSize({ width: 1280, height: 800 })
    const card = page.getByRole('navigation', { name: 'Account' }).locator('xpath=..')
    await expect.poll(() => card.isVisible()).toBe(true)
    await expect.poll(() => page.getByRole('heading', { name: 'Log in' }).count()).toBe(1)
    await expect.poll(() => page.getByText('Bring order to the party.').isVisible()).toBe(true)
    await expect.poll(
      () => page.locator('img[src="/brand/confetti-icon-128.png"]').evaluate(img => (img as HTMLImageElement).naturalWidth)
    ).toBeGreaterThan(0)

    const box = (await card.boundingBox())!
    expect(box.width).toBe(400)
    expect(Math.abs(box.x + box.width / 2 - 640)).toBeLessThanOrEqual(1)
    const logo = (await page.locator('img[src="/brand/confetti-icon-128.png"]').boundingBox())!
    const footer = (await page.getByRole('link', { name: 'Create an account' }).boundingBox())!
    expect(Math.abs(logo.y - (800 - footer.y - footer.height))).toBeLessThanOrEqual(6)

    expect(await page.locator('body').innerText()).not.toMatch(/forgot/i)
  })

  // The design's palette (`.cf` / `.cf.light`) as computed colours.
  const palette = {
    dark: { surface: 'rgb(21, 16, 51)', border: 'rgb(43, 36, 86)', field: 'rgb(11, 6, 34)', button: 'rgb(147, 51, 234)' },
    light: { surface: 'rgb(255, 255, 255)', border: 'rgb(227, 224, 238)', field: 'rgb(247, 246, 251)', button: 'rgb(126, 34, 206)' }
  } as const

  test('styles the card, fields and button in dark and light mode', async () => {
    const page = await createPage('/login')
    const card = page.getByRole('navigation', { name: 'Account' }).locator('xpath=..')
    const style = (locator: Locator, property: string) => locator
      .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

    for (const mode of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: mode })
      const expected = palette[mode]
      await expect.poll(() => style(card, 'background-color')).toBe(expected.surface)
      await expect.poll(() => style(card, 'border-top-color')).toBe(expected.border)
      await expect.poll(() => style(card, 'border-top-left-radius')).toBe('16px')
      await expect.poll(() => style(page.getByLabel('Email address'), 'background-color')).toBe(expected.field)
      await expect.poll(() => style(page.getByLabel('Email address'), 'height')).toBe('44px')
      await expect.poll(() => style(page.getByRole('button', { name: 'Log in' }), 'background-color')).toBe(expected.button)
    }
  })

  test('fits a narrow screen without sideways scrolling', async () => {
    const page = await createPage('/login')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(
      () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(0)
    const fields = await page.locator('input').evaluateAll(
      inputs => inputs.map(input => input.getBoundingClientRect())
    )
    expect(fields.length).toBeGreaterThan(1)
    for (const field of fields) {
      expect(field.left).toBeGreaterThanOrEqual(0)
      expect(field.right).toBeLessThanOrEqual(390)
      expect(field.width).toBeGreaterThanOrEqual(200)
    }
    const submit = await page.getByRole('button', { name: 'Log in' }).boundingBox()
    expect(submit!.x + submit!.width).toBeLessThanOrEqual(390)
  })
})
