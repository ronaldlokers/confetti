import { defineEventHandler, readValidatedBody, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { createToken } from '#server/services/tokens/personal-access-tokens'
import { apiError } from '#server/utils/api-error'
import { requireUser } from '#server/utils/require-user'
import { issueTokenSchema } from '#shared/contracts/token'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  if (event.req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw apiError(400, 'Expected JSON')
  }
  const input = await readValidatedBody(event, issueTokenSchema)
  const token = await createToken(useDatabase(), user.id, input)
  if (!token) throw apiError(404, 'Project not found')

  event.res.headers.set('Cache-Control', 'no-store')
  setResponseStatus(event, 201)
  return token
})
