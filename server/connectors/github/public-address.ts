import { BlockList, isIP } from 'node:net'

const PRIVATE = new BlockList()
for (const [network, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) {
  PRIVATE.addSubnet(network, prefix, 'ipv4')
}
for (const [network, prefix] of [['::', 127], ['fc00::', 7], ['fe80::', 10]] as const) PRIVATE.addSubnet(network, prefix, 'ipv6')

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
  if (version) return !PRIVATE.check(host, version === 4 ? 'ipv4' : 'ipv6')
  return host.includes('.') && !LOCAL_NAME.test(host)
}
