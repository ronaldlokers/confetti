import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { afterEach, expect, inject } from 'vitest'

import { oauthClient, oauthClientResource } from '#server/database/schema/oauth'
import { oauthDecisionResponseSchema, type oauthDecisionSchema } from '#shared/contracts/oauth-consent'
import { database } from '~~/test/e2e-cleanup'
import type { TestAccount } from '~~/test/fixtures/auth'
import type { z } from 'zod'

export const origin = new URL(inject('e2eHost')).origin
export const resource = `${origin}/mcp`
export const redirectUri = 'https://app.example/callback'

const clientIds: string[] = []
afterEach(async () => {
  for (const clientId of clientIds.splice(0)) await database.delete(oauthClient).where(eq(oauthClient.clientId, clientId))
})

/** An app whose metadata Confetti already has, so that nothing is fetched from the internet. */
export async function createOAuthApp() {
  const clientId = `https://app.example/${randomUUID()}`
  clientIds.push(clientId)
  await database.insert(oauthClient).values({
    id: randomUUID(),
    clientId,
    name: 'Party Planner',
    redirectUris: [redirectUri],
    tokenEndpointAuthMethod: 'none',
    grantTypes: ['authorization_code', 'refresh_token'],
    responseTypes: ['code'],
    createdAt: new Date(),
    updatedAt: new Date()
  })
  await database.insert(oauthClientResource).values({ id: randomUUID(), clientId, resourceId: resource })
  const verifier = randomBytes(32).toString('base64url')
  const authorizeUrl = (changes: Record<string, string> = {}) => `${origin}/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    state: 'the-state',
    resource,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    ...changes
  })}`
  const token = (fields: Record<string, string>) => fetch(`${origin}/api/auth/oauth2/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, resource, ...fields })
  })
  /** Exchanges the code in the address the app was called back on. */
  const redeem = (callback: string, changes: Record<string, string> = {}) => token({
    grant_type: 'authorization_code',
    code: new URL(callback).searchParams.get('code')!,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    ...changes
  })
  return { clientId, authorizeUrl, token, redeem }
}

/** A signed-in person without a browser. */
export async function signIn({ email, password }: TestAccount) {
  const response = await fetch(`${origin}/api/auth/sign-in/email`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password })
  })
  expect(response.status).toBe(200)
  const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')

  /** The query string of the consent page the app's sign-in link leads to. */
  const openConsent = async (link: string) => {
    // To a script the endpoint answers with the address instead of a redirect.
    const { url } = await (await fetch(link, { headers: { cookie } })).json() as { url: string }
    const location = new URL(url, origin)
    expect(location.pathname, location.href).toBe('/oauth/consent')
    return location.search.slice(1)
  }
  const decide = (decision: z.input<typeof oauthDecisionSchema>, headers: Record<string, string> = { origin }) => fetch(`${origin}/api/oauth/consent`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers }, body: JSON.stringify(decision)
  })
  /** The address the app is called back on after the person's answer. */
  const answer = async (decision: Parameters<typeof decide>[0]) => {
    const response = await decide(decision)
    expect(response.status).toBe(200)
    return oauthDecisionResponseSchema.parse(await response.json()).url
  }
  return { cookie, openConsent, decide, answer }
}
