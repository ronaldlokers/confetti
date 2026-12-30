import { isIP } from 'node:net'
import { expect, test } from 'vitest'

import { isPrivateIp } from './private-ip'

test.each([
  '10.0.0.1', '127.0.0.1', '192.0.0.192', '198.18.0.1', '224.0.0.1', '255.255.255.255',
  '::1', 'fd00::1', 'fec0::1', 'ff02::1', '::ffff:127.0.0.1',
  // IPv4 addresses reached through a translator.
  '64:ff9b::7f00:1', '64:ff9b::a00:1', '64:ff9b:1::1', '2002:7f00:1::'
])('%s is private', (address) => {
  expect(isPrivateIp(address, isIP(address))).toBe(true)
})

// A translator is how a server without IPv4 reaches a public push service.
test.each(['8.8.8.8', '2606:4700::1111', '64:ff9b::808:808'])('%s is public', (address) => {
  expect(isPrivateIp(address, isIP(address))).toBe(false)
})
