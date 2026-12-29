import { env } from 'node:process'
import type { H3Event } from 'h3'

import { clientIp, trustedProxies } from '../client-ip'

const trusted = trustedProxies(env.CONFETTI_TRUSTED_PROXIES)

/** The request with `x-forwarded-for` reduced to the visitor: Better Auth counts its sign-in limits by that header. */
export function authRequest(event: H3Event) {
  const request = toWebRequest(event)
  const headers = new Headers(request.headers)
  const remote = event.node?.req.socket.remoteAddress
  if (remote) headers.set('x-forwarded-for', clientIp(headers.get('x-forwarded-for'), remote, trusted))
  else headers.delete('x-forwarded-for')
  return new Request(request, { headers })
}
