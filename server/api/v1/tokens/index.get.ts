import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listTokens } from '#server/services/tokens/personal-access-tokens'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  event.res.headers.set('Cache-Control', 'no-store')
  return listTokens(useDatabase(), user.id)
})
