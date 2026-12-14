import { env } from 'node:process'
import { defineEventHandler } from 'nuxt/server'

import { oidcConfig } from '#server/config'
import { oidcProviderId } from '~~/lib/auth'

// Tells the login and register pages which providers to offer; never the client secret.
export default defineEventHandler(() => {
  const oidc = oidcConfig(env)
  return { oidc: oidc && { id: oidcProviderId, name: oidc.name } }
})
