import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { env } from 'node:process'
import { betterAuth } from 'better-auth'
import { APIError } from 'better-auth/api'
import { displayNameSchema } from '../shared/contracts/profile.ts'
import { useDatabase } from '../server/database/index.ts'
import * as schema from '../server/database/schema/auth.ts'

export const auth = betterAuth({
  // Confetti's own names; without a URL, Better Auth derives it from the request (development and tests).
  secret: env.CONFETTI_AUTH_SECRET,
  baseURL: env.CONFETTI_URL,
  database: drizzleAdapter(useDatabase(), {
    provider: 'pg',
    schema
  }),
  databaseHooks: {
    user: {
      update: {
        before: async (data) => {
          if (data.name === undefined) return
          const name = displayNameSchema.safeParse(data.name)
          if (!name.success) throw new APIError('BAD_REQUEST', { message: 'Invalid display name' })
          return { data: { ...data, name: name.data } }
        }
      }
    }
  },
  emailAndPassword: {
    enabled: true,
    autoSignIn: false
  }
})
