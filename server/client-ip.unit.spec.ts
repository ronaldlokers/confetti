import { expect, test } from 'vitest'

import { clientIp, trustedProxies } from './client-ip'

const trusted = trustedProxies()

test.each([
  ['a proxy on this machine', '203.0.113.7', '127.0.0.1', '203.0.113.7'],
  ['a proxy on a Docker network, reached over IPv4-mapped IPv6', '203.0.113.7', '::ffff:172.18.0.1', '203.0.113.7'],
  ['a header the visitor sent, which the proxy added to', '6.6.6.6, 203.0.113.7', '127.0.0.1', '203.0.113.7'],
  ['a private address the visitor sent', '10.0.0.9, 203.0.113.7', '127.0.0.1', '203.0.113.7'],
  ['two private proxies', '6.6.6.6, 203.0.113.7, 10.0.0.2', '10.0.0.3', '203.0.113.7'],
  ['a visitor without a proxy, who sent the header', '6.6.6.6', '198.51.100.4', '198.51.100.4'],
  ['no header', null, '198.51.100.4', '198.51.100.4'],
  ['a visitor on the local network', '192.168.1.50', '172.18.0.1', '192.168.1.50'],
  ['an entry that is no address', '6.6.6.6, unknown', '127.0.0.1', '127.0.0.1'],
  ['an IPv6 visitor', '2001:db8::1', '::1', '2001:db8::1']
])('finds the visitor behind %s', (_, header, remote, expected) => {
  expect(clientIp(header, remote, trusted)).toBe(expected)
})

test('skips a public proxy only when it is listed', () => {
  const header = '6.6.6.6, 203.0.113.7, 198.51.100.1'

  expect(clientIp(header, '10.0.0.2', trusted)).toBe('198.51.100.1')
  expect(clientIp(header, '10.0.0.2', trustedProxies('198.51.100.0/24, 2001:db8::/32'))).toBe('203.0.113.7')
  expect(clientIp(header, '10.0.0.2', trustedProxies('198.51.100.1'))).toBe('203.0.113.7')
})

test.each(['cloudflare', '198.51.100.0/33', '198.51.100.0/', '198.51.100.0/24/8'])('rejects the entry %s', (entry) => {
  expect(() => trustedProxies(entry)).toThrow()
})
