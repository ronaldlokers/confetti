import { BlockList } from 'node:net'

const PRIVATE = new BlockList()
for (const [network, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) {
  PRIVATE.addSubnet(network, prefix, 'ipv4')
}
for (const [network, prefix] of [['::', 127], ['fc00::', 7], ['fe80::', 10]] as const) PRIVATE.addSubnet(network, prefix, 'ipv6')

/** Whether an IP address is on this machine or a private network. An IPv4 address written as IPv6 counts too. */
export const isPrivateIp = (address: string, family: number) => PRIVATE.check(address, family === 4 ? 'ipv4' : 'ipv6')
