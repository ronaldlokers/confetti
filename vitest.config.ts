/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { defineConfig } from 'vitest/config'

export default defineConfig(() => {
  const testEnv = parseEnv(readFileSync('.env.test', 'utf8'))
  const databaseUrl = testEnv.CONFETTI_DATABASE_URL

  if (!databaseUrl) {
    throw new Error('CONFETTI_DATABASE_URL is required for tests')
  }

  if (new URL(databaseUrl).pathname !== '/confetti_test') {
    throw new Error('Tests require the confetti_test database')
  }

  return {
    resolve: {
      alias: {
        '~~': fileURLToPath(new URL('.', import.meta.url)),
        '#server': fileURLToPath(new URL('./server', import.meta.url)),
        '#shared': fileURLToPath(new URL('./shared', import.meta.url))
      }
    },
    test: {
      env: testEnv,
      projects: [
        {
          test: {
            name: 'unit',
            globalSetup: ['./test/unit-global-setup.ts'],
            include: ['**/*.unit.spec.ts'],
            environment: 'node'
          }
        },
        {
          test: {
            name: 'e2e',
            // Milliseconds added to every API response in the test browser, so a fast machine behaves like a
            // loaded CI runner (see test/helpers/page.ts). E2E_API_DELAY=0 turns it off.
            env: { ...testEnv, E2E_API_DELAY: process.env.E2E_API_DELAY ?? '300' },
            // Includes browser startup, authentication and navigation across pages.
            testTimeout: 30_000,
            // Parallel browser workers can take more than a second to render on CI.
            expect: { poll: { timeout: 5000 } },
            globalSetup: ['./test/e2e-global-setup.ts'],
            include: ['**/*.e2e.spec.ts'],
            environment: 'node',
            fileParallelism: true,
            maxWorkers: 4,
            // Its own group, after unit: vitest needs this for a different maxWorkers, and some unit specs
            // alter shared test-database tables, so they must not overlap with the e2e files.
            sequence: { groupOrder: 1 }
          }
        }
      ]
    }
  }
})
