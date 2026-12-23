import { defineEventHandler, getRouterParam } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { InviteUnavailableError, joinInvite } from '#server/services/projects/join-invite'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { inviteJoinResponseSchema, inviteSecretSchema } from '#shared/contracts/invite'

export default defineEventHandler(async (event) => {
  // Joining is a person's own choice, so an API token never does it.
  const user = await requireUser(event, 'session')
  const secret = inviteSecretSchema.safeParse(getRouterParam(event, 'secret'))
  if (!secret.success) throw apiError(404, 'Invite not found')

  try {
    return inviteJoinResponseSchema.parse(await joinInvite(useDatabase(), user.id, secret.data))
  } catch (error) {
    if (error instanceof InviteUnavailableError) throw apiError(404, 'Invite not found')
    throw error
  }
})
