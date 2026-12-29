/// <reference types="node" />
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'

import {
  buildFixture,
  createTestContext,
  loadFixture,
  setTestContext,
  startServer,
  stopServer
} from '@nuxt/test-utils/e2e'
import pg from 'pg'
import type { TestProject } from 'vitest/node'

import { oidcClient, startOidcProvider } from './oidc-provider'
import { createRunDatabases } from './run-databases'

// Builds the app once and serves it for every e2e file (see test/e2e.ts).
// The test-only /test-error page is added to this build only, never to a normal one.
export default async function setup(project: TestProject) {
  const env = parseEnv(readFileSync('.env.test', 'utf8'))

  // The files share one server, so they share one database too. It belongs to this run and is dropped after it.
  const { urls, drop } = await createRunDatabases(1)

  // Every e2e page offers OpenID Connect sign-in through this stand-in provider.
  const oidc = await startOidcProvider()

  // Known before the start, because the server has to know its own public URL.
  const port = await freePort()

  const ctx = createTestContext({
    browser: false,
    port,
    // Not production: better-auth's in-memory rate limit (3 sign-ups/logins per 10s) would
    // otherwise be shared by every file now that they use one server, and fail them with 429.
    env: {
      ...env,
      CONFETTI_DATABASE_URL: urls[0],
      NODE_ENV: 'test',
      // The build loads .env, whose CONFETTI_URL is the dev server: the OIDC callback and MCP sign-in must come back here.
      CONFETTI_URL: `http://127.0.0.1:${port}`,
      CONFETTI_OIDC_ISSUER: oidc.issuer,
      CONFETTI_OIDC_CLIENT_ID: oidcClient.clientId,
      CONFETTI_OIDC_CLIENT_SECRET: oidcClient.clientSecret,
      CONFETTI_OIDC_NAME: 'Test ID'
    },
    nuxtConfig: {
      // The registry of this build holds the fixture connector.
      alias: { '#connectors': fileURLToPath(new URL('./connectors', import.meta.url)) },
      hooks: {
        'pages:extend'(pages: Array<Record<string, unknown>>) {
          pages.push({
            name: 'test-error',
            path: '/test-error',
            file: fileURLToPath(new URL('../app/unexpected-error.e2e.fixture.vue', import.meta.url))
          })
        }
      }
    }
  })

  try {
    console.info('[e2e] building the app once for all e2e files')
    await loadFixture()
    await buildFixture()
    await startServer()
  } catch (error) {
    await stop()
    throw error
  }

  project.provide('databaseUrls', urls)
  project.provide('e2eHost', ctx.url!)
  project.provide('serverEntry', join(ctx.nuxt!.options.nitro.output!.dir!, 'server/index.mjs'))
  project.provide('oidcIssuer', oidc.issuer)

  // The server process is a child of this process and is killed here; the build dir is removed by test-utils.
  async function stop() {
    setTestContext(ctx)
    await stopServer()
    await Promise.all((ctx.teardown ?? []).map(fn => fn()))
    await oidc.close()
    await drop()
  }

  // Runs on teardown, also when tests fail.
  return async () => {
    const leftovers = await listLeftovers(urls[0]!).finally(stop)
    // An error in teardown makes the run fail.
    if (leftovers.length) {
      throw new Error(`Specs left these rows behind. Register them with registerCleanup() from ~~/test/e2e-cleanup:\n  ${leftovers.join('\n  ')}`)
    }
  }
}

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  server.close()
  await once(server, 'close')
  return port
}

/** The projects and users that no spec removed. */
async function listLeftovers(databaseUrl: string) {
  const client = new pg.Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    const { rows } = await client.query<{ leftover: string }>(`
      SELECT format('project %s "%s" of %s', p.prefix, p.name, u.email) AS leftover FROM project p JOIN "user" u ON u.id = p.owner_id
      UNION ALL SELECT format('user "%s" %s', name, email) FROM "user" WHERE connector_id IS NULL
      ORDER BY leftover`)
    return rows.map(row => row.leftover)
  } finally {
    await client.end()
  }
}
