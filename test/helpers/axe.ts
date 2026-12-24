import { createRequire } from 'node:module'

import type { AxeResults } from 'axe-core'

import type { E2ePage } from './page'

const axePath = createRequire(import.meta.url).resolve('axe-core')

// Axe's WCAG 2.1 A/AA and best-practice rules, colour contrast included, as "rule: selector" lines.
export async function violations(page: E2ePage) {
  await page.addScriptTag({ path: axePath })
  const result = await page.evaluate(() => (window as unknown as { axe: { run: (context: Document, options: object) => Promise<AxeResults> } }).axe.run(document, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']
  }))
  return result.violations.flatMap(violation => violation.nodes.map(node => `${violation.id}: ${node.target.join(' ')}`))
}
