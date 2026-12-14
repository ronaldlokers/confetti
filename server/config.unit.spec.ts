import { expect, test } from 'vitest'

import { loadConfig } from './config'

const valid = {
  NUXT_DATABASE_URL: 'postgres://confetti:secret@db:5432/confetti',
  BETTER_AUTH_SECRET: 'a'.repeat(32),
  BETTER_AUTH_URL: 'https://confetti.example.com'
}

test('accepts a complete configuration and migrates on start by default', () => {
  expect(loadConfig({ ...valid, NODE_ENV: 'production' })).toEqual({
    databaseUrl: valid.NUXT_DATABASE_URL,
    migrateOnStart: true
  })
})

test('turns off migrations on start', () => {
  expect(loadConfig({ ...valid, CONFETTI_MIGRATE_ON_START: 'false' }).migrateOnStart).toBe(false)
})

test('names every missing variable', () => {
  expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(
    'Confetti cannot start, check its environment variables:\n'
    + '  NUXT_DATABASE_URL is required\n'
    + '  BETTER_AUTH_SECRET is required\n'
    + '  BETTER_AUTH_URL is required'
  )
})

test('names invalid variables', () => {
  expect(() => loadConfig({
    NUXT_DATABASE_URL: 'mysql://db/confetti',
    BETTER_AUTH_SECRET: 'short',
    BETTER_AUTH_URL: 'confetti.example.com',
    CONFETTI_MIGRATE_ON_START: 'yes'
  })).toThrow(
    '  NUXT_DATABASE_URL must be a postgres:// URL\n'
    + '  BETTER_AUTH_SECRET must be at least 32 characters\n'
    + '  BETTER_AUTH_URL must be an http:// or https:// URL\n'
    + '  CONFETTI_MIGRATE_ON_START must be true or false'
  )
})

test('needs the public URL only in production', () => {
  const { BETTER_AUTH_URL: _, ...withoutUrl } = valid

  expect(loadConfig({ ...withoutUrl, NODE_ENV: 'test' }).databaseUrl).toBe(valid.NUXT_DATABASE_URL)
  expect(() => loadConfig({ ...withoutUrl, NODE_ENV: 'production' })).toThrow('  BETTER_AUTH_URL is required')
})
