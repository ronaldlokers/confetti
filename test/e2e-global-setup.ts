/// <reference types="node" />
import { readFileSync } from 'node:fs'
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
import type { TestProject } from 'vitest/node'

import { oidcClient, startOidcProvider } from './oidc-provider'

// Builds the app once and serves it for every e2e file (see test/e2e.ts).
// The test-only /test-error page is added to this build only, never to a normal one.
export default async function setup(project: TestProject) {
  const env = parseEnv(readFileSync('.env.test', 'utf8'))

  if (new URL(env.CONFETTI_DATABASE_URL ?? '').pathname !== '/confetti_test') {
    throw new Error('E2E tests require the confetti_test database')
  }

  // Every e2e page offers OpenID Connect sign-in through this stand-in provider.
  const oidc = await startOidcProvider()

  const ctx = createTestContext({
    browser: false,
    // Not production: better-auth's in-memory rate limit (3 sign-ups/logins per 10s) would
    // otherwise be shared by every file now that they use one server, and fail them with 429.
    env: {
      ...env,
      NODE_ENV: 'test',
      // The build loads .env, whose CONFETTI_URL is the dev server: the OIDC callback must come back here.
      CONFETTI_URL: '',
      CONFETTI_OIDC_ISSUER: oidc.issuer,
      CONFETTI_OIDC_CLIENT_ID: oidcClient.clientId,
      CONFETTI_OIDC_CLIENT_SECRET: oidcClient.clientSecret,
      CONFETTI_OIDC_NAME: 'Test ID'
    },
    nuxtConfig: {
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
    await teardown()
    throw error
  }

  project.provide('e2eHost', ctx.url!)
  project.provide('oidcIssuer', oidc.issuer)

  // Runs on teardown, also when tests fail. The server process is a child of
  // this process and is killed here; the build dir is removed by test-utils.
  async function teardown() {
    setTestContext(ctx)
    await stopServer()
    await Promise.all((ctx.teardown ?? []).map(fn => fn()))
    await oidc.close()
  }

  return teardown
}
