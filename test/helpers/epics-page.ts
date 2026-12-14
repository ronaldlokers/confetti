import { expect } from 'vitest'
import type { E2ePage } from '~~/test/helpers/page'

type TestPage = E2ePage

export async function createEpic(page: TestPage, title: string) {
  await page.getByRole('button', { name: 'New epic' }).click()
  await page.getByRole('textbox', { name: 'Epic title' }).fill(title)
  await page.keyboard.press('Enter')
  await expect.poll(() => page.locator('[data-epic-create]').count()).toBe(0)
}
