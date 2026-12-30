import { BlockList } from 'node:net'

const PRIVATE = new BlockList()
// Also the ranges that are not one computer on the internet: protocol assignments, benchmarks, multicast and reserved.
for (const [network, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) {
  PRIVATE.addSubnet(network, prefix, 'ipv4')
  // The same addresses through a NAT64 translator. Public ones stay usable: it is how an IPv6-only server reaches IPv4.
  PRIVATE.addSubnet(`64:ff9b::${network}`, 96 + prefix, 'ipv6')
}
// A local translator, the old 6to4 tunnel, and local and multicast addresses.
for (const [network, prefix] of [['::', 127], ['64:ff9b:1::', 48], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) PRIVATE.addSubnet(network, prefix, 'ipv6')

/** Whether an IP address is on this machine or a private network. An IPv4 address written as IPv6 counts too. */
export const isPrivateIp = (address: string, family: number) => PRIVATE.check(address, family === 4 ? 'ipv4' : 'ipv6')
