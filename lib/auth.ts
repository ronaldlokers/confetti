import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { env } from 'node:process'
import { betterAuth } from 'better-auth'
import { APIError } from 'better-auth/api'
import { genericOAuth } from 'better-auth/plugins/generic-oauth'
import { oidcConfig } from '../server/config.ts'
import { registrationOpen } from '../server/registration.ts'
import { INVITE_COOKIE } from '../server/services/projects/join-invite.ts'
import { displayNameSchema } from '../shared/contracts/profile.ts'
import { useDatabase } from '../server/database/index.ts'
import * as schema from '../server/database/schema/auth.ts'

const oidc = oidcConfig(env)

// The callback is <CONFETTI_URL>/api/auth/callback/oidc.
export const oidcProviderId = 'oidc'

export const auth = betterAuth({
  // Confetti's own names; without a URL, Better Auth derives it from the request (development and tests).
  secret: env.CONFETTI_AUTH_SECRET,
  baseURL: env.CONFETTI_URL || undefined,
  database: drizzleAdapter(useDatabase(), {
    provider: 'pg',
    schema
  }),
  databaseHooks: {
    user: {
      // Every sign-in method creates people through here: email and password, and a first OpenID Connect sign-in.
      create: {
        before: async (newUser, context) => {
          // Not FORBIDDEN: with autoSignIn off, sign-up turns a 403 into a fake success.
          // A working invite link, remembered in a cookie by the invitation page, lets a new account in.
          if (!await registrationOpen(undefined, context?.getCookie(INVITE_COOKIE) ?? undefined, newUser.email)) {
            throw new APIError('BAD_REQUEST', { code: 'registration_closed', message: 'Registration is closed' })
          }
        }
      },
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
  },
  account: {
    accountLinking: {
      // A provider never takes over an existing account by email, even with email_verified true;
      // people connect it from the Account page while signed in.
      disableImplicitLinking: true,
      // Connecting from the Account page proves control of the provider account, so its email need not be
      // verified (Authentik reports false by default) or match the Confetti email.
      trustedProviders: [oidcProviderId],
      allowDifferentEmails: true
    }
  },
  plugins: oidc
    ? [genericOAuth({
        config: [{
          providerId: oidcProviderId,
          name: oidc.name,
          discoveryUrl: new URL('.well-known/openid-configuration', oidc.issuer.endsWith('/') ? oidc.issuer : `${oidc.issuer}/`).href,
          requireIdTokenVerification: true,
          pkce: true,
          clientId: oidc.clientId,
          clientSecret: oidc.clientSecret,
          scopes: ['openid', 'email', 'profile']
        }]
      })]
    : []
})
