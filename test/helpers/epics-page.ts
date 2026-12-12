import type { createPage } from '@nuxt/test-utils/e2e'
import { expect } from 'vitest'

type TestPage = Awaited<ReturnType<typeof createPage>>

export async function createEpic(page: TestPage, title: string) {
  await page.getByRole('button', { name: 'New epic' }).click()
  await page.getByRole('textbox', { name: 'Epic title' }).fill(title)
  await page.keyboard.press('Enter')
  await expect.poll(() => page.locator('[data-epic-create]').count()).toBe(0)
}
