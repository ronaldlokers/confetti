import { randomUUID } from 'node:crypto'
import { inject } from 'vitest'
import type { E2ePage } from './page'
import type { NextSignIn } from '../oidc-provider'

// Sets what the stand-in provider (test/oidc-provider.ts) returns for this page's next sign-in. Each page has
// its own browser context, so the cookie keeps parallel spec files apart.
export async function nextSignIn(page: E2ePage, next: NextSignIn) {
  const id = randomUUID()
  const issuer = inject('oidcIssuer')
  await page.context().addCookies([{ name: 'e2e-next', value: id, url: issuer }])
  await fetch(`${issuer}/test/next?id=${id}`, { method: 'POST', body: JSON.stringify(next) })
}
