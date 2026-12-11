import { randomUUID } from 'node:crypto'

import { $fetch } from '@nuxt/test-utils/e2e'
import type { Page } from 'playwright-core'

export type TestAccount = {
  name: string
  email: string
  password: string
}

export async function createTestAccount(
  overrides: Partial<TestAccount> = {}
): Promise<TestAccount> {
  const account = {
    name: 'Confetti Tester',
    email: `${randomUUID()}@example.com`,
    password: 'confetti-test-password',
    ...overrides
  }

  // Sign-up is rate limited (a few per ten seconds); short tests in a row can hit it, so wait it out.
  for (let attempt = 0; ; attempt++) {
    try {
      await $fetch('/api/auth/sign-up/email', {
        method: 'POST',
        body: account
      })
      break
    } catch (error) {
      if (attempt >= 3 || (error as { statusCode?: number }).statusCode !== 429) throw error
      await new Promise(resolve => setTimeout(resolve, 5000))
    }
  }

  return account
}

export async function loginTestAccount(page: Page, account: TestAccount) {
  const status = await page.evaluate(async ({ email, password }) => {
    const response = await fetch('/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password })
    })

    return response.status
  }, account)

  if (status !== 200) {
    throw new Error(`Test account login failed with status ${status}`)
  }
}
