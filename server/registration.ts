import { env } from 'node:process'

import { useDatabase, type Database } from './database/index.ts'
import { user } from './database/schema/auth.ts'
import { inviteWorks } from './services/projects/join-invite.ts'

/**
 * Whether someone new may create an account. CONFETTI_ALLOW_REGISTRATION=false closes registration for every
 * sign-in method, except for the first account of an empty installation and for someone who holds a working invite link.
 */
export async function registrationOpen(database: Pick<Database, 'select'> = useDatabase(), inviteSecret?: string) {
  if (env.CONFETTI_ALLOW_REGISTRATION !== 'false') return true
  // ponytail: two first sign-ups at the same instant could both pass; harmless for a single owner setting up.
  const [someone] = await database.select({ id: user.id }).from(user).limit(1)
  return !someone || (!!inviteSecret && await inviteWorks(database, inviteSecret))
}
