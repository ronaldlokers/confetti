import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

// A minimal OpenID Connect provider for the e2e server: discovery, authorize (approves at once), token
// with PKCE, JWKS and userinfo. A test sets what the next sign-in returns with POST /test/next?id=<id> and
// a matching e2e-next cookie on the issuer, so spec files running at the same time never swap profiles.
type Profile = { sub: string, email: string, email_verified: boolean, name: string, tokenFails?: boolean }
export type NextSignIn = Profile | { error: string }

export const oidcClient = { clientId: 'confetti-e2e', clientSecret: 'confetti-e2e-secret' }

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url')

export async function startOidcProvider() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'e2e', alg: 'RS256', use: 'sig' }
  const codes = new Map<string, { next: Profile, nonce?: string, challenge?: string }>()
  const nexts = new Map<string, NextSignIn>()
  let issuer = ''

  const idToken = (claims: Record<string, unknown>) => {
    const now = Math.floor(Date.now() / 1000)
    const body = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'e2e' }))}.${base64url(JSON.stringify({
      iss: issuer, aud: oidcClient.clientId, iat: now, exp: now + 300, ...claims
    }))}`
    return `${body}.${base64url(sign('sha256', Buffer.from(body), privateKey))}`
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', issuer)
    let body = ''
    for await (const chunk of request) body += chunk
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    }

    if (url.pathname === '/.well-known/openid-configuration') {
      return json(200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        userinfo_endpoint: `${issuer}/userinfo`,
        jwks_uri: `${issuer}/jwks`,
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256']
      })
    }

    if (url.pathname === '/jwks') return json(200, { keys: [jwk] })

    if (url.pathname === '/test/next') {
      nexts.set(url.searchParams.get('id') ?? '', JSON.parse(body))
      return json(200, {})
    }

    if (url.pathname === '/authorize') {
      const redirect = new URL(url.searchParams.get('redirect_uri')!)
      redirect.searchParams.set('state', url.searchParams.get('state') ?? '')
      const id = /(?:^|; )e2e-next=([^;]*)/.exec(request.headers.cookie ?? '')?.[1] ?? ''
      const current = nexts.get(id)
      nexts.delete(id)

      if (!current || 'error' in current) {
        redirect.searchParams.set('error', current?.error ?? 'server_error')
      } else {
        const code = randomUUID()
        codes.set(code, {
          next: current,
          nonce: url.searchParams.get('nonce') ?? undefined,
          challenge: url.searchParams.get('code_challenge') ?? undefined
        })
        redirect.searchParams.set('code', code)
      }

      response.writeHead(302, { location: redirect.href }).end()
      return
    }

    if (url.pathname === '/token') {
      const form = new URLSearchParams(body)
      const grant = codes.get(form.get('code') ?? '')
      codes.delete(form.get('code') ?? '')
      const verifier = form.get('code_verifier') ?? ''

      if (!grant || grant.next.tokenFails) return json(500, { error: 'server_error' })
      if (form.get('client_secret') !== oidcClient.clientSecret) return json(401, { error: 'invalid_client' })
      if (!grant.challenge || base64url(createHash('sha256').update(verifier).digest()) !== grant.challenge) {
        return json(400, { error: 'invalid_grant' })
      }

      const { sub, email, email_verified, name } = grant.next
      return json(200, {
        access_token: `access-${sub}`,
        token_type: 'Bearer',
        expires_in: 300,
        id_token: idToken({ sub, email, email_verified, name, nonce: grant.nonce })
      })
    }

    json(404, { error: 'not_found' })
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return { issuer, close: () => new Promise<void>(resolve => server.close(() => resolve())) }
}
