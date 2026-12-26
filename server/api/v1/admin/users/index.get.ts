import { defineEventHandler } from 'nuxt/server'

import { useDatabase } from '#server/database'
import { listUsers } from '#server/services/admin/administrators'
import { requireAdminUser } from '#server/utils/admin-route'

export default defineEventHandler(async (event) => {
  await requireAdminUser(event)
  event.res.headers.set('Cache-Control', 'no-store')
  return { items: await listUsers(useDatabase()) }
})
