import { requireMcpAuth } from '@better-auth/mcp'

import { useDatabase } from '#server/database'
import { lookupConnectedApp } from '#server/services/oauth/connected-apps'
import { auth, oauth } from '~~/lib/auth'

/** Who an OAuth access token for /mcp acts for, or undefined when it is not valid, not for /mcp or no longer connected. */
export async function lookupOAuthAccess(request: Request) {
  if (!oauth) return undefined
  let claims: { sub?: string, azp?: unknown, iat?: number } | undefined
  // Checks the signature, the issuer, that the token is for /mcp and that it has not expired.
  await requireMcpAuth(auth, (_, valid) => {
    claims = valid
    return new Response()
  }, { resource: oauth.resource, issuer: oauth.origin, requiredScopes: ['mcp'] })(request)

  if (typeof claims?.sub !== 'string' || typeof claims.azp !== 'string' || typeof claims.iat !== 'number') return undefined
  return lookupConnectedApp(useDatabase(), claims.sub, claims.azp, claims.iat)
}
