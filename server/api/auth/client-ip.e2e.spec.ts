import { randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { expect, inject, test } from 'vitest'

import { session, user } from '#server/database/schema/auth'
import { setupE2e } from '~~/test/e2e'
import { database, registerCleanup } from '~~/test/e2e-cleanup'

const emails: string[] = []
registerCleanup(() => ({ emails: emails.splice(0) }))

await setupE2e()

test('takes the visitor address from the proxy, not from a header the visitor sent', async () => {
  const account = { name: 'Proxy', email: `${randomUUID()}@example.com`, password: 'confetti-test-password' }
  emails.push(account.email)
  // As a proxy on this machine passes on a request that already carried the header.
  const post = (path: string) => fetch(new URL(`/api/auth/${path}`, inject('e2eHost')), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '6.6.6.6, 203.0.113.7' },
    body: JSON.stringify(account)
  })
  expect((await post('sign-up/email')).status).toBe(200)
  expect((await post('sign-in/email')).status).toBe(200)

  const rows = await database.select({ ip: session.ipAddress }).from(session).innerJoin(user, eq(user.id, session.userId)).where(eq(user.email, account.email))
  expect(rows).toEqual([{ ip: '203.0.113.7' }])
})
