import { defineEventHandler, readValidatedBody } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { setDefaultThemes } from '#server/services/admin/default-themes'
import { requireAdminUser } from '#server/utils/admin-route'
import { defaultThemesInputSchema } from '#shared/contracts/admin'

export default defineEventHandler(async (event) => {
  await requireAdminUser(event)
  return setDefaultThemes(useDatabase(), await readValidatedBody(event, defaultThemesInputSchema))
})
