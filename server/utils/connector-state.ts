import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { env } from 'node:process'

import { z } from 'zod'

const VALID_FOR = 60 * 60_000

const setupSchema = z.strictObject({
  connectorId: z.string(),
  scope: z.enum(['admin', 'project']),
  projectId: z.string().nullable(),
  userId: z.string()
})
const payloadSchema = setupSchema.extend({ expiresAt: z.number() })

type Setup = z.infer<typeof setupSchema>

function sign(data: string) {
  const secret = env.CONFETTI_AUTH_SECRET
  if (!secret) throw new Error('CONFETTI_AUTH_SECRET is required')
  return createHmac('sha256', Buffer.from(hkdfSync('sha256', secret, '', 'confetti connector state', 32))).update(data).digest()
}

/** Goes along when an action sends someone to another site. It says who started the setup and where, signed by Confetti. */
export function createState(setup: Setup) {
  const data = Buffer.from(JSON.stringify({ ...setup, expiresAt: Date.now() + VALID_FOR })).toString('base64url')
  return `${data}.${sign(data).toString('base64url')}`
}

/** The setup a state was made for, undefined when it is changed, malformed or older than an hour. */
export function readState(state: string): Setup | undefined {
  const [data, signature, ...rest] = state.split('.')
  if (!data || !signature || rest.length) return undefined
  const given = Buffer.from(signature, 'base64url')
  const expected = sign(data)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined
  const { expiresAt, ...setup } = payloadSchema.parse(JSON.parse(Buffer.from(data, 'base64url').toString('utf8')))
  return expiresAt > Date.now() ? setup : undefined
}
