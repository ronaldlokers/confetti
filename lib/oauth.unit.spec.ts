import { randomUUID } from 'node:crypto'

import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { betterAuth } from 'better-auth'
import { like } from 'drizzle-orm'
import { afterAll, expect, test } from 'vitest'

import * as authSchema from '#server/database/schema/auth'
import * as oauthSchema from '#server/database/schema/oauth'
import { database } from '~~/test/helpers/database'
import { oauthPlugins } from './oauth'

const origin = 'https://confetti.example'
const documents = new Map<string, object>()

const auth = betterAuth({
  baseURL: origin,
  secret: 'a'.repeat(32),
  database: drizzleAdapter(database, { provider: 'pg', schema: { ...authSchema, ...oauthSchema } }),
  plugins: oauthPlugins({ origin, resource: `${origin}/mcp` }, async input => Response.json(documents.get(String(input))))
})

afterAll(async () => {
  await database.delete(oauthSchema.oauthClient).where(like(oauthSchema.oauthClient.clientId, 'https://app.example/%'))
  await database.delete(oauthSchema.oauthResource)
})

/** Opens the authorize endpoint for an app whose metadata document lists one redirect URI. */
async function authorize(redirectUri: string, extra: Record<string, string> = {}, init?: RequestInit) {
  const clientId = `https://app.example/${randomUUID()}.json`
  documents.set(clientId, {
    client_id: clientId,
    client_name: 'App',
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none'
  })
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    state: 'state',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    resource: `${origin}/mcp`,
    ...extra
  })
  const response = await auth.handler(new Request(`${origin}/api/auth/oauth2/authorize?${query}`, init))
  return { status: response.status, location: new URL(response.headers.get('location') ?? '/none', origin) }
}

test.each(['https://app.example/callback', 'http://localhost/callback', 'http://127.0.0.1/callback'])(
  'an app that sends people to %s may ask for access', async (redirectUri) => {
    const { location } = await authorize(redirectUri)
    expect(location.origin + location.pathname).toBe(`${origin}/oauth/consent`)
    expect(location.searchParams.get('redirect_uri')).toBe(redirectUri)
  })

test('an app that sends people to another site than its own is refused, without going there', async () => {
  const { location } = await authorize('https://other.example/callback')
  expect(location.pathname).not.toBe('/oauth/consent')
  expect(location.origin).toBe(origin)
})

test('an app cannot skip the consent screen or turn it into an endless sign-in', async () => {
  const { location } = await authorize('https://app.example/callback', { prompt: 'none', max_age: '0', scope: 'mcp' })
  expect(location.pathname).toBe('/oauth/consent')
  expect(location.searchParams.getAll('prompt')).toEqual(['consent'])
  expect(location.searchParams.has('max_age')).toBe(false)
  expect(location.searchParams.get('scope')).toBe('mcp offline_access')
})

test('asking for access works with GET only, so that no request gets around the consent screen', async () => {
  expect((await authorize('https://app.example/callback', {}, { method: 'POST' })).status).toBe(405)
})
