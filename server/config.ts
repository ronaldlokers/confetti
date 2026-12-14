import { z } from 'zod'

const required = (rule: string) => (issue: { input: unknown }) => issue.input ? rule : 'is required'

const publicUrl = z.url({ protocol: /^https?$/, error: required('must be an http:// or https:// URL') })

// Development and tests derive the public URL from the request; production must state it.
const configSchema = (production: boolean) => z.object({
  CONFETTI_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: required('must be a postgres:// URL') }),
  CONFETTI_AUTH_SECRET: z.string({ error: required('must be text') }).min(32, 'must be at least 32 characters'),
  CONFETTI_URL: production ? publicUrl : publicUrl.optional(),
  CONFETTI_MIGRATE_ON_START: z.enum(['true', 'false'], { error: 'must be true or false' }).default('true')
})

export class ConfigError extends Error {}

export function loadConfig(env: Record<string, string | undefined>) {
  const result = configSchema(env.NODE_ENV === 'production').safeParse(env)

  if (!result.success) {
    const problems = result.error.issues.map(issue => `  ${issue.path.join('.')} ${issue.message}`)
    throw new ConfigError(`Confetti cannot start, check its environment variables:\n${problems.join('\n')}`)
  }

  return {
    databaseUrl: result.data.CONFETTI_DATABASE_URL,
    migrateOnStart: result.data.CONFETTI_MIGRATE_ON_START === 'true'
  }
}
