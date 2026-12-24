import { defineEventHandler } from 'nuxt/server'

import { useLiveUpdates } from '#server/services/live-updates'
import { requireUser } from '#server/utils/require-user'

/** The signals an open page listens to (server-sent events). They say that something changed; the page reads what through the other endpoints. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event, 'session')
  return new Response(useLiveUpdates().open(user.id, event.req.signal), {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      // nginx would hold the signals back.
      'X-Accel-Buffering': 'no'
    }
  })
})
