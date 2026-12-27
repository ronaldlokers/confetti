import { drizzleAdapter } from '@better-auth/drizzle-adapter'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { env } from 'node:process'
import { eq } from 'drizzle-orm'
import { betterAuth } from 'better-auth'
import { APIError } from 'better-auth/api'
import { genericOAuth } from 'better-auth/plugins/generic-oauth'
import { oauthConfig, oidcConfig } from '../server/config.ts'
import { registrationOpen } from '../server/registration.ts'
import { promoteFirstUser } from '../server/services/admin/administrators.ts'
import { INVITE_COOKIE } from '../server/services/projects/join-invite.ts'
import { THEME_FIELDS, THEMES } from '../shared/constants/themes.ts'
import { displayNameSchema } from '../shared/contracts/profile.ts'
import { useDatabase } from '../server/database/index.ts'
import * as authSchema from '../server/database/schema/auth.ts'
import * as oauthSchema from '../server/database/schema/oauth.ts'
import { projectAgent } from '../server/database/schema/project-agent.ts'
import { closedOAuthPaths, oauthPlugins } from './oauth.ts'

const oidc = oidcConfig(env)

/** Null when MCP apps cannot sign people in here; tokens still work then. */
export const oauth = oauthConfig(env)

// The callback is <CONFETTI_URL>/api/auth/callback/oidc.
export const oidcProviderId = 'oidc'

export const auth = betterAuth({
  // Confetti's own names; without a URL, Better Auth derives it from the request (development and tests).
  secret: env.CONFETTI_AUTH_SECRET,
  baseURL: env.CONFETTI_URL || undefined,
  database: drizzleAdapter(useDatabase(), {
    provider: 'pg',
    schema: { ...authSchema, ...oauthSchema }
  }),
  // Part of the session, so the web UI knows whether to offer Administration. `input: false`: nobody sets it on themselves.
  user: {
    additionalFields: {
      isAdmin: { type: 'boolean', input: false, defaultValue: false },
      lightTheme: { type: 'string', required: false },
      darkTheme: { type: 'string', required: false }
    }
  },
  databaseHooks: {
    // Agents work through their API token only, and the bot of a connector does nothing itself. They have no account, and
    // this refuses a session for them anyway.
    session: {
      create: {
        before: async (session) => {
          const [found] = await useDatabase().select({ agent: projectAgent.userId, connector: authSchema.user.connectorId }).from(authSchema.user)
            .leftJoin(projectAgent, eq(projectAgent.userId, authSchema.user.id)).where(eq(authSchema.user.id, session.userId))
          if (found?.agent) throw new APIError('FORBIDDEN', { message: 'Agents cannot sign in' })
          if (found?.connector) throw new APIError('FORBIDDEN', { message: 'Connectors cannot sign in' })
        }
      }
    },
    user: {
      // Every sign-in method creates people through here: email and password, and a first OpenID Connect sign-in.
      create: {
        before: async (newUser, context) => {
          // Not FORBIDDEN: with autoSignIn off, sign-up turns a 403 into a fake success.
          // A working invite link, remembered in a cookie by the invitation page, lets a new account in.
          if (!await registrationOpen(undefined, context?.getCookie(INVITE_COOKIE) ?? undefined, newUser.email)) {
            throw new APIError('BAD_REQUEST', { code: 'registration_closed', message: 'Registration is closed' })
          }
        },
        after: async (created) => {
          await promoteFirstUser(useDatabase(), created.id)
        }
      },
      update: {
        before: async (data) => {
          for (const mode of ['light', 'dark'] as const) {
            const theme = data[THEME_FIELDS[mode]]
            if (theme != null && !THEMES[mode].some(({ id }) => id === theme)) throw new APIError('BAD_REQUEST', { message: 'Unknown theme' })
          }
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
  disabledPaths: oauth ? closedOAuthPaths : [],
  plugins: [
    ...oidc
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
      : [],
    ...oauth ? oauthPlugins(oauth, fetchClientMetadataResource) : []
  ]
})
