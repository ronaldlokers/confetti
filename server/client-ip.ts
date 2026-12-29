import { BlockList, isIP } from 'node:net'

// A reverse proxy on the same machine or Docker network connects from one of these.
const PRIVATE_RANGES = ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '::1/128', 'fc00::/7', 'fe80::/10']

const family = (ip: string) => isIP(ip) === 6 ? 'ipv6' : 'ipv4'

/** The private ranges plus `extra`, a comma-separated list of addresses and CIDR ranges. Throws on an entry that is neither. */
export function trustedProxies(extra = '') {
  const list = new BlockList()
  for (const entry of [...PRIVATE_RANGES, ...extra.split(',').map(part => part.trim()).filter(Boolean)]) {
    const [address = '', prefix, ...rest] = entry.split('/')
    if (!isIP(address) || rest.length || (prefix !== undefined && !/^\d+$/.test(prefix))) throw new Error(`Not an address or CIDR range: ${entry}`)
    if (prefix === undefined) list.addAddress(address, family(address))
    else list.addSubnet(address, Number(prefix), family(address))
  }
  return list
}

/**
 * The address of the visitor: going back from the connecting address through `x-forwarded-for`, the first one that is
 * not a trusted proxy. Whatever a visitor put in the header themselves is further left and never reached.
 */
export function clientIp(forwardedFor: string | null, remote: string, trusted: BlockList) {
  let client = remote
  for (const hop of [remote, ...forwardedFor?.split(',').reverse() ?? []].map(part => part.trim())) {
    if (!isIP(hop)) break
    client = hop
    if (!trusted.check(hop, family(hop))) break
  }
  return client
}
