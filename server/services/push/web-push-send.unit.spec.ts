import { createECDH, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { expect, test, vi } from 'vitest'
import { generateVAPIDKeys } from 'web-push'

import { webPushSend } from './web-push-send'

test('never connects to a name that resolves to a private address', async () => {
  let connections = 0
  const server = createServer((socket) => {
    connections++
    socket.destroy()
  }).listen(0, 'localhost')
  await once(server, 'listening')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const browser = createECDH('prime256v1')

  const result = await webPushSend({
    endpoint: `https://localhost:${(server.address() as AddressInfo).port}/push`,
    p256dh: browser.generateKeys('base64url'),
    auth: randomBytes(16).toString('base64url')
  }, { title: 'Title', body: '', url: '/cards/AB-1', tag: 'tag' }, generateVAPIDKeys(), 60)
  server.close()

  expect(result).toBe('failed')
  expect(connections).toBe(0)
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('localhost is a private address'))
  warn.mockRestore()
})
