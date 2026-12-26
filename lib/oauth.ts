import { cimd } from '@better-auth/cimd'
import { mcp } from '@better-auth/mcp'
import type { BetterAuthPlugin } from 'better-auth'
import { jwt } from 'better-auth/plugins/jwt'

type MetadataFetch = Parameters<typeof cimd>[0]['fetchClientMetadataResource']

/** Endpoints of the plugins below that Confetti does not offer. Server code can still call them through `auth.api`. */
export const closedOAuthPaths = [
  // The consent page has its own route, which also stores what the person allowed (server/api/oauth/consent.post.ts).
  '/oauth2/consent',
  '/oauth2/continue',
  '/oauth2/get-consent',
  '/oauth2/get-consents',
  '/oauth2/update-consent',
  '/oauth2/delete-consent',
  // Apps come in through their metadata document only.
  '/oauth2/register',
  '/oauth2/create-client',
  '/oauth2/update-client',
  '/oauth2/delete-client',
  '/oauth2/get-client',
  '/oauth2/get-clients',
  '/oauth2/client/rotate-secret',
  '/oauth2/client/rotate-keys',
  '/oauth2/public-client',
  '/oauth2/public-client-prelogin',
  // Nothing here signs people in to other sites or reads their profile.
  '/oauth2/introspect',
  '/oauth2/userinfo',
  '/oauth2/end-session',
  '/oauth2/end-session/confirm',
  '/token'
]

/** Shows the consent page on every authorization request, whatever the app asks for. */
const alwaysAskConsent: BetterAuthPlugin = {
  id: 'always-ask-consent',
  // Not a before hook: the provider runs those again when it continues the request after consent, which would never end.
  async onRequest(request) {
    const url = new URL(request.url)
    if (!url.pathname.endsWith('/oauth2/authorize')) return
    if (request.method !== 'GET') return { response: new Response(null, { status: 405, headers: { allow: 'GET' } }) }

    url.searchParams.set('prompt', 'consent')
    // Would ask for a new sign-in that Confetti's login page does not do.
    url.searchParams.delete('max_age')
    // Without offline_access there is no refresh token, and the app would ask again every hour.
    const scopes = url.searchParams.get('scope')?.split(' ').filter(Boolean) ?? []
    url.searchParams.set('scope', [...new Set([...scopes, 'mcp', 'offline_access'])].join(' '))
    return { request: new Request(url, request) }
  }
}

/** The OAuth server for the MCP endpoint. See docs/mcp-oauth.md. */
export function oauthPlugins({ origin, resource }: { origin: string, resource: string }, fetchClientMetadataResource: MetadataFetch) {
  return [
    alwaysAskConsent,
    jwt({
      jwt: { issuer: origin },
      disableSettingJwtHeader: true
    }),
    mcp({
      resource,
      // One page for both: it sends people to the login page first when nobody is signed in.
      loginPage: '/oauth/consent',
      consentPage: '/oauth/consent',
      scopes: ['mcp', 'offline_access'],
      grantTypes: ['authorization_code', 'refresh_token'],
      accessTokenExpiresIn: 60 * 60,
      // Counted from the last refresh, so an app that is in use stays connected.
      refreshTokenExpiresIn: 30 * 24 * 60 * 60
    }),
    cimd({
      fetchClientMetadataResource,
      metadataProfile: 'mcp-2026-07-28',
      // An app may only send people to its own site or to their own machine, so the host on the consent page is true.
      originBoundFields: ['redirect_uris', 'post_logout_redirect_uris']
    })
  ]
}
