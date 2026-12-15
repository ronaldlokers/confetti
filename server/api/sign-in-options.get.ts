import { env } from 'node:process'
import { defineEventHandler } from 'nuxt/server'

import { oidcConfig } from '#server/config'
import { registrationOpen } from '#server/registration'
import { oidcProviderId } from '~~/lib/auth'

// Tells the login and register pages which providers to offer and whether new accounts are allowed; never the client secret.
export default defineEventHandler(async () => {
  const oidc = oidcConfig(env)
  return { oidc: oidc && { id: oidcProviderId, name: oidc.name }, registration: await registrationOpen() }
})
