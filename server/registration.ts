import { env } from 'node:process'

import { useDatabase, type Database } from './database/index.ts'
import { user } from './database/schema/auth.ts'

/**
 * Whether someone new may create an account. CONFETTI_ALLOW_REGISTRATION=false closes registration for every
 * sign-in method, except for the first account of an empty installation.
 */
export async function registrationOpen(database: Pick<Database, 'select'> = useDatabase()) {
  if (env.CONFETTI_ALLOW_REGISTRATION !== 'false') return true
  // ponytail: two first sign-ups at the same instant could both pass; harmless for a single owner setting up.
  const [someone] = await database.select({ id: user.id }).from(user).limit(1)
  return !someone
}
