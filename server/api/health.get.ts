import { sql } from 'drizzle-orm'
import { defineEventHandler, setResponseStatus } from 'nuxt/server'

import { useDatabase } from '#server/database'

// For container healthchecks and Kubernetes probes: no login, no details.
export default defineEventHandler(async (event) => {
  try {
    await useDatabase().execute(sql`SELECT 1`)
    return { status: 'ok' }
  } catch {
    setResponseStatus(event, 503)
    return { status: 'unavailable' }
  }
})
