import { defineEventHandler, getRouterParam, setCookie } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { INVITE_COOKIE, previewInvite } from '#server/services/projects/join-invite'
import { apiError } from '#server/utils/api-error'
import { inviteSecretSchema, invitePreviewSchema } from '#shared/contracts/invite'
import { auth } from '~~/lib/auth'

// Public: whoever holds the link may look at it. It never names the project unless the link works.
export default defineEventHandler(async (event) => {
  const secret = inviteSecretSchema.safeParse(getRouterParam(event, 'secret'))
  if (!secret.success) throw apiError(404, 'Invite not found')

  const session = await auth.api.getSession({ headers: event.req.headers })
  const preview = invitePreviewSchema.parse(await previewInvite(useDatabase(), secret.data, session?.user.id))
  event.res.headers.set('Cache-Control', 'no-store')
  // Lets this person register while registration is closed; the sign-up re-checks the link.
  if (preview.state === 'active') {
    setCookie(event, INVITE_COOKIE, secret.data, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 3600, secure: event.url.protocol === 'https:' })
  }
  return preview
})
