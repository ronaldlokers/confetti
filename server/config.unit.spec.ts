import { expect, test } from 'vitest'

import { loadConfig, oauthConfig, oidcConfig } from './config'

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
    CONFETTI_MIGRATE_ON_START: 'yes',
    CONFETTI_ALLOW_REGISTRATION: 'no'
  })).toThrow(
    '  CONFETTI_DATABASE_URL must be a postgres:// URL\n'
    + '  CONFETTI_AUTH_SECRET must be at least 32 characters\n'
    + '  CONFETTI_URL must be an http:// or https:// URL\n'
    + '  CONFETTI_MIGRATE_ON_START must be true or false\n'
    + '  CONFETTI_ALLOW_REGISTRATION must be true or false'
  )
})

test('needs the public URL only in production', () => {
  const { CONFETTI_URL: _, ...withoutUrl } = valid

  expect(loadConfig({ ...withoutUrl, NODE_ENV: 'test' }).databaseUrl).toBe(valid.CONFETTI_DATABASE_URL)
  expect(() => loadConfig({ ...withoutUrl, NODE_ENV: 'production' })).toThrow('  CONFETTI_URL is required')
})

test('turns on OpenID Connect when issuer, client ID and client secret are set', () => {
  const oidc = {
    CONFETTI_OIDC_ISSUER: 'https://auth.example.com/application/o/confetti/',
    CONFETTI_OIDC_CLIENT_ID: 'confetti',
    CONFETTI_OIDC_CLIENT_SECRET: 'secret'
  }

  expect(() => loadConfig({ ...valid, ...oidc })).not.toThrow()
  expect(oidcConfig(oidc)).toEqual({
    issuer: oidc.CONFETTI_OIDC_ISSUER,
    clientId: 'confetti',
    clientSecret: 'secret',
    name: 'single sign-on'
  })
  expect(oidcConfig({ ...oidc, CONFETTI_OIDC_NAME: 'Authentik' })?.name).toBe('Authentik')
})

test('leaves OpenID Connect off when none of its variables are set, also as empty text', () => {
  expect(() => loadConfig({ ...valid, CONFETTI_OIDC_ISSUER: '', CONFETTI_OIDC_CLIENT_ID: '' })).not.toThrow()
  expect(oidcConfig({ ...valid, CONFETTI_OIDC_ISSUER: '' })).toBeNull()
})

test('names the missing OpenID Connect variables of a partial setup', () => {
  expect(() => loadConfig({ ...valid, CONFETTI_OIDC_CLIENT_ID: 'confetti' })).toThrow(
    'Confetti cannot start, check its environment variables:\n'
    + '  CONFETTI_OIDC_ISSUER is required for OpenID Connect sign-in\n'
    + '  CONFETTI_OIDC_CLIENT_SECRET is required for OpenID Connect sign-in'
  )
  expect(oidcConfig({ CONFETTI_OIDC_CLIENT_ID: 'confetti', CONFETTI_OIDC_CLIENT_SECRET: 'secret' })).toBeNull()
})

test('needs addresses or ranges as trusted proxies', () => {
  expect(() => loadConfig({ ...valid, CONFETTI_TRUSTED_PROXIES: '198.51.100.0/24, 2001:db8::1' })).not.toThrow()
  expect(() => loadConfig({ ...valid, CONFETTI_TRUSTED_PROXIES: 'cloudflare' }))
    .toThrow('  CONFETTI_TRUSTED_PROXIES must be a comma-separated list of addresses and CIDR ranges')
})

test('needs an http(s) issuer URL', () => {
  expect(() => loadConfig({
    ...valid,
    CONFETTI_OIDC_ISSUER: 'auth.example.com',
    CONFETTI_OIDC_CLIENT_ID: 'confetti',
    CONFETTI_OIDC_CLIENT_SECRET: 'secret'
  })).toThrow('  CONFETTI_OIDC_ISSUER must be an http:// or https:// URL')
})

test('turns on OAuth for MCP when the public URL is https, or http on this machine', () => {
  const confetti = { origin: 'https://c.example', resource: 'https://c.example/mcp' }

  expect(oauthConfig({ CONFETTI_URL: 'https://c.example' })).toEqual(confetti)
  expect(oauthConfig({ CONFETTI_URL: 'https://c.example/' })).toEqual(confetti)
  expect(oauthConfig({ CONFETTI_URL: 'http://localhost:3000' })?.resource).toBe('http://localhost:3000/mcp')
  expect(oauthConfig({ CONFETTI_URL: 'http://127.0.0.1:3000' })?.origin).toBe('http://127.0.0.1:3000')
})

test.each(['http://c.example', 'http://localhost.example', 'c.example', '', undefined])(
  'leaves OAuth for MCP off for the public URL %s', (url) => {
    expect(oauthConfig({ CONFETTI_URL: url })).toBeNull()
  })
