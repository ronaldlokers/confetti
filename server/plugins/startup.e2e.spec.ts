/// <reference types="node" />
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer, type AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'

import '~~/test/e2e'

// A command run inside a running container finds the server's port taken.
describe('server commands', () => {
  const running = createServer()

  beforeAll(async () => {
    await once(running.listen(0, '127.0.0.1'), 'listening')
  })
  afterAll(() => {
    running.close()
  })

  const run = (...args: string[]) => {
    const { port } = running.address() as AddressInfo
    const result = spawnSync(process.execPath, [inject('serverEntry'), ...args], {
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), NITRO_PORT: String(port) },
      encoding: 'utf8',
      timeout: 20_000
    })
    return { status: result.status, output: result.stdout + result.stderr }
  }

  it('migrates without starting the web server', () => {
    const { status, output } = run('--migrate')
    expect(output).not.toContain('EADDRINUSE')
    expect(output).toContain('Database migrations are up to date')
    expect(status).toBe(0)
  })

  it('makes an administrator without starting the web server', () => {
    const { status, output } = run('--make-admin', 'nobody@example.com')
    expect(output).not.toContain('EADDRINUSE')
    expect(output).toContain('There is no account with the email address nobody@example.com')
    expect(status).toBe(1)
  })
})
