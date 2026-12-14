import { expect, test } from 'vitest'

import { loadConfig } from './config'

const valid = {
  CONFETTI_DATABASE_URL: 'postgres://confetti:secret@db:5432/confetti',
  CONFETTI_AUTH_SECRET: 'a'.repeat(32),
  CONFETTI_URL: 'https://confetti.example.com'
}

test('accepts a complete configuration and migrates on start by default', () => {
  expect(loadConfig({ ...valid, NODE_ENV: 'production' })).toEqual({
    databaseUrl: valid.CONFETTI_DATABASE_URL,
    migrateOnStart: true
  })
})

test('turns off migrations on start', () => {
  expect(loadConfig({ ...valid, CONFETTI_MIGRATE_ON_START: 'false' }).migrateOnStart).toBe(false)
})

test('names every missing variable', () => {
  expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(
    'Confetti cannot start, check its environment variables:\n'
    + '  CONFETTI_DATABASE_URL is required\n'
    + '  CONFETTI_AUTH_SECRET is required\n'
    + '  CONFETTI_URL is required'
  )
})

test('names invalid variables', () => {
  expect(() => loadConfig({
    CONFETTI_DATABASE_URL: 'mysql://db/confetti',
    CONFETTI_AUTH_SECRET: 'short',
    CONFETTI_URL: 'confetti.example.com',
    CONFETTI_MIGRATE_ON_START: 'yes'
  })).toThrow(
    '  CONFETTI_DATABASE_URL must be a postgres:// URL\n'
    + '  CONFETTI_AUTH_SECRET must be at least 32 characters\n'
    + '  CONFETTI_URL must be an http:// or https:// URL\n'
    + '  CONFETTI_MIGRATE_ON_START must be true or false'
  )
})

test('needs the public URL only in production', () => {
  const { CONFETTI_URL: _, ...withoutUrl } = valid

  expect(loadConfig({ ...withoutUrl, NODE_ENV: 'test' }).databaseUrl).toBe(valid.CONFETTI_DATABASE_URL)
  expect(() => loadConfig({ ...withoutUrl, NODE_ENV: 'production' })).toThrow('  CONFETTI_URL is required')
})
