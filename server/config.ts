import { z } from 'zod'

import { trustedProxies } from './client-ip.ts'

const required = (rule: string) => (issue: { input: unknown }) => issue.input ? rule : 'is required'

const publicUrl = z.url({ protocol: /^https?$/, error: required('must be an http:// or https:// URL') })

function isProxyList(value: string) {
  try {
    trustedProxies(value)
    return true
  } catch {
    return false
  }
}

// Development and tests derive the public URL from the request; production must state it.
const configSchema = (production: boolean) => z.object({
  CONFETTI_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: required('must be a postgres:// URL') }),
  CONFETTI_AUTH_SECRET: z.string({ error: required('must be text') }).min(32, 'must be at least 32 characters'),
  CONFETTI_URL: production ? publicUrl : publicUrl.optional(),
  CONFETTI_MIGRATE_ON_START: z.enum(['true', 'false'], { error: 'must be true or false' }).default('true'),
  CONFETTI_ALLOW_REGISTRATION: z.enum(['true', 'false'], { error: 'must be true or false' }).default('true'),
  CONFETTI_OIDC_ISSUER: publicUrl.optional(),
  CONFETTI_TRUSTED_PROXIES: z.string().refine(isProxyList, 'must be a comma-separated list of addresses and CIDR ranges').optional()
})

const oidcVariables = ['CONFETTI_OIDC_ISSUER', 'CONFETTI_OIDC_CLIENT_ID', 'CONFETTI_OIDC_CLIENT_SECRET'] as const

export class ConfigError extends Error {}

/** The OpenID Connect provider, or null unless all three variables are set (loadConfig reports a partial setup). */
export function oidcConfig(env: Record<string, string | undefined>) {
  const [issuer, clientId, clientSecret] = oidcVariables.map(name => env[name])
  if (!issuer || !clientId || !clientSecret) return null
  return { issuer, clientId, clientSecret, name: env.CONFETTI_OIDC_NAME || 'single sign-on' }
}

/**
 * Where MCP apps sign people in, or null when that is off. OAuth needs https, except on this machine; without a public
 * URL there is no fixed address to issue tokens for.
 */
export function oauthConfig(env: Record<string, string | undefined>) {
  if (!env.CONFETTI_URL || !URL.canParse(env.CONFETTI_URL)) return null
  const { protocol, hostname, origin } = new URL(env.CONFETTI_URL)
  const local = protocol === 'http:' && ['localhost', '127.0.0.1'].includes(hostname)
  return protocol === 'https:' || local ? { origin, resource: `${origin}/mcp` } : null
}

export function loadConfig(env: Record<string, string | undefined>) {
  // Compose passes unset variables as empty text.
  const set = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''))
  const result = configSchema(set.NODE_ENV === 'production').safeParse(set)
  const problems = result.success ? [] : result.error.issues.map(issue => `  ${issue.path.join('.')} ${issue.message}`)

  if (oidcVariables.some(name => set[name])) {
    for (const name of oidcVariables) {
      if (!set[name]) problems.push(`  ${name} is required for OpenID Connect sign-in`)
    }
  }

  if (!result.success || problems.length) {
    throw new ConfigError(`Confetti cannot start, check its environment variables:\n${problems.join('\n')}`)
  }

  return {
    databaseUrl: result.data.CONFETTI_DATABASE_URL,
    migrateOnStart: result.data.CONFETTI_MIGRATE_ON_START === 'true'
  }
}
