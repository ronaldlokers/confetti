import { isIP } from 'node:net'

import { isPrivateIp } from '#server/utils/private-ip'

const LOCAL_NAME = /(^|\.)(localhost|local|lan|home|internal|intranet|test|home\.arpa)$/

/**
 * Whether GitHub could reach this address, as far as the address itself tells.
 * ponytail: a public name that leads to a private network passes; the page then never shows a received event.
 */
export function isPublicAddress(url: string) {
  const { protocol, hostname } = new URL(url)
  if (protocol !== 'https:') return false
  const host = hostname.replace(/^\[|\]$|\.$/g, '')
  const version = isIP(host)
  if (version) return !isPrivateIp(host, version)
  return host.includes('.') && !LOCAL_NAME.test(host)
}
