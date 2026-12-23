import { env } from 'node:process'
import { defineEventHandler, getCookie } from 'nuxt/server'

import { oidcConfig } from '#server/config'
import { registrationOpen } from '#server/registration'
import { INVITE_COOKIE } from '#server/services/projects/join-invite'
import { oidcProviderId } from '~~/lib/auth'

// Tells the login and register pages which providers to offer and whether new accounts are allowed; never the client secret.
export default defineEventHandler(async (event) => {
  const oidc = oidcConfig(env)
  return { oidc: oidc && { id: oidcProviderId, name: oidc.name }, registration: await registrationOpen(undefined, getCookie(event, INVITE_COOKIE)) }
})
