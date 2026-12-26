import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listAdministratorNames } from '#server/services/admin/administrators'
import { requireUser } from '#server/utils/require-user'

export default defineEventHandler(async (event) => {
  await requireUser(event, 'session')
  return { names: await listAdministratorNames(useDatabase()) }
})
